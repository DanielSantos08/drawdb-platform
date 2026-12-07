import type { IncomingMessage, Server as HttpServer } from "node:http";
import { nanoid } from "nanoid";
import { WebSocket, WebSocketServer } from "ws";
import type { AuthorizationService } from "../../application/AuthorizationService.js";
import type { CollaborationRoomService } from "../../application/CollaborationRoomService.js";
import type { DiagramApplicationService } from "../../application/DiagramApplicationService.js";
import type { IdentityApplicationService } from "../../application/IdentityApplicationService.js";
import type { ActorIdentity } from "../../domain/entities/diagram.js";
import type { AuthenticatedPrincipal } from "../../domain/entities/security.js";
import { DomainError, ForbiddenError } from "../../domain/errors.js";
import type { IDomainEventBus } from "../../domain/ports/repositories.js";
import { resolvePrincipalFromIncomingMessage } from "../http/authMiddleware.js";
import { InboundWsMessageSchema } from "./protocol.js";

interface ManagedSocket extends WebSocket {
  sessionId: string;
  principal: AuthenticatedPrincipal;
  shareToken?: string;
  diagramId?: string;
  clientId?: string;
  canWrite?: boolean;
  isAlive: boolean;
  msgWindowStart: number;
  msgCount: number;
  joinWindowStart: number;
  joinCount: number;
}

export interface WebSocketGatewayOptions {
  corsAllowedOrigins?: string[];
  authRequired?: boolean;
}

const MAX_WS_PAYLOAD_BYTES = 4 * 1024 * 1024;
const HEARTBEAT_INTERVAL_MS = 25_000;
const WS_MSG_WINDOW_MS = 5_000;
const WS_MAX_MSGS_PER_WINDOW = 150;
const WS_JOIN_WINDOW_MS = 60_000;
const WS_MAX_JOINS_PER_WINDOW = 20;

function isOriginAllowedForUpgrade(
  originHeader: string | undefined,
  hostHeader: string | undefined,
  allowedOrigins: string[],
): boolean {
  // Non-browser clients (CLI, tests, Node WS) may omit Origin
  if (!originHeader) return true;
  if (allowedOrigins.includes(originHeader)) return true;
  if (!hostHeader) return false;
  try {
    const parsedOrigin = new URL(originHeader);
    return parsedOrigin.host.toLowerCase() === hostHeader.toLowerCase();
  } catch {
    return false;
  }
}

function sendJson(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export class WebSocketGateway {
  private readonly wss: WebSocketServer;
  private readonly socketsByDiagram = new Map<string, Set<ManagedSocket>>();
  private readonly unsubscribeBus: () => void;
  private readonly heartbeatTimer: NodeJS.Timeout;

  private readonly allowedOrigins: string[];
  private readonly authRequired: boolean;

  constructor(
    httpServer: HttpServer,
    private readonly diagramService: DiagramApplicationService,
    private readonly roomService: CollaborationRoomService,
    private readonly identityService: IdentityApplicationService,
    private readonly authorizationService: AuthorizationService,
    eventBus: IDomainEventBus,
    options: WebSocketGatewayOptions = {},
  ) {
    this.allowedOrigins = options.corsAllowedOrigins ?? [];
    this.authRequired = options.authRequired ?? true;

    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_WS_PAYLOAD_BYTES,
    });

    httpServer.on("upgrade", (req, socket, head) => {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (url.pathname !== "/ws") {
        socket.destroy();
        return;
      }

      // Anti-CSWSH (Cross-Site WebSocket Hijacking) Origin verification
      if (
        !isOriginAllowedForUpgrade(
          req.headers.origin,
          req.headers.host,
          this.allowedOrigins,
        )
      ) {
        socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
        socket.destroy();
        return;
      }

      let principal: AuthenticatedPrincipal;
      let shareToken: string | undefined;
      try {
        shareToken = url.searchParams.get("shareToken")?.trim() || undefined;
        principal = resolvePrincipalFromIncomingMessage(
          req,
          this.identityService,
          shareToken,
        );
      } catch {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        const managed = ws as ManagedSocket;
        managed.principal = principal;
        managed.shareToken = shareToken;
        this.wss.emit("connection", managed, req);
      });
    });

    this.wss.on("connection", (rawSocket: WebSocket, _req: IncomingMessage) => {
      this.handleConnection(rawSocket as ManagedSocket);
    });

    this.unsubscribeBus = eventBus.subscribe((event) => {
      switch (event.type) {
        case "diagram.delta_applied": {
          this.broadcastToRoom(
            event.diagramId,
            {
              type: "diagram.delta",
              diagramId: event.diagramId,
              revision: event.revision,
              name: event.name,
              delta: event.delta,
              actor: event.actor,
              originClientId: event.originClientId,
              occurredAt: event.occurredAt,
            },
            (sock) => sock.clientId === event.originClientId,
          );
          break;
        }
        case "diagram.snapshot_replaced": {
          this.broadcastToRoom(
            event.diagramId,
            {
              type: "diagram.snapshot",
              diagramId: event.diagramId,
              revision: event.revision,
              name: event.name,
              document: event.document,
              source: event.source,
              summary: event.summary,
              actor: event.actor,
              originClientId: event.originClientId,
              occurredAt: event.occurredAt,
            },
            (sock) => sock.clientId === event.originClientId,
          );
          break;
        }
        case "diagram.version_created": {
          this.broadcastToRoom(event.diagramId, {
            type: "diagram.version_created",
            diagramId: event.diagramId,
            versionNumber: event.versionNumber,
            revision: event.revision,
            revisionId: event.revisionId,
            summary: event.summary,
            actor: event.actor,
            occurredAt: event.occurredAt,
          });
          break;
        }
        case "diagram.ai_status": {
          this.broadcastToRoom(event.diagramId, {
            type: "diagram.ai_status",
            diagramId: event.diagramId,
            active: event.active,
            toolName: event.toolName,
            actor: event.actor,
            occurredAt: event.occurredAt,
          });
          break;
        }
        case "diagram.deleted": {
          this.broadcastToRoom(event.diagramId, {
            type: "diagram.deleted",
            diagramId: event.diagramId,
            actor: event.actor,
            occurredAt: event.occurredAt,
          });
          break;
        }
      }
    });

    this.heartbeatTimer = setInterval(() => {
      for (const client of this.wss.clients) {
        const sock = client as ManagedSocket;
        if (!sock.isAlive) {
          sock.terminate();
          continue;
        }
        sock.isAlive = false;
        sock.ping();
      }
    }, HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimer.unref();
  }

  private handleConnection(socket: ManagedSocket): void {
    socket.sessionId = nanoid(12);
    socket.isAlive = true;
    const now = Date.now();
    socket.msgWindowStart = now;
    socket.msgCount = 0;
    socket.joinWindowStart = now;
    socket.joinCount = 0;

    socket.on("pong", () => {
      socket.isAlive = true;
    });

    socket.on("message", (rawBuffer) => {
      // Per-socket sliding-window rate limiter
      const ts = Date.now();
      if (ts - socket.msgWindowStart > WS_MSG_WINDOW_MS) {
        socket.msgWindowStart = ts;
        socket.msgCount = 1;
      } else {
        socket.msgCount += 1;
        if (socket.msgCount > WS_MAX_MSGS_PER_WINDOW) {
          sendJson(socket, {
            type: "collab.error",
            code: "RATE_LIMITED",
            message: "WebSocket message rate limit exceeded.",
          });
          if (socket.msgCount > WS_MAX_MSGS_PER_WINDOW + 25) {
            socket.close(1008, "Rate limit exceeded");
          }
          return;
        }
      }
      let decoded: unknown;
      try {
        decoded = JSON.parse(rawBuffer.toString("utf8"));
      } catch {
        sendJson(socket, {
          type: "collab.error",
          code: "INVALID_JSON",
          message: "Malformed JSON message.",
        });
        return;
      }

      const parsed = InboundWsMessageSchema.safeParse(decoded);
      if (!parsed.success) {
        sendJson(socket, {
          type: "collab.error",
          code: "INVALID_MESSAGE",
          message: "Unsupported or invalid collaboration payload.",
        });
        return;
      }

      this.dispatchMessage(socket, parsed.data);
    });

    socket.on("close", () => {
      this.cleanupSocket(socket);
    });
  }

  private buildVerifiedActor(
    socket: ManagedSocket,
    fallbackClientId: string,
    fallbackName: string,
    fallbackColor?: string,
  ): ActorIdentity {
    if (socket.principal.kind !== "anonymous") {
      return {
        id: socket.principal.user.id,
        name: socket.principal.user.displayName,
        kind: "human",
        color: fallbackColor || socket.principal.user.avatarColor,
      };
    }
    return {
      id: fallbackClientId,
      name: fallbackName.trim(),
      kind: "human",
      color: fallbackColor ?? "#3b82f6",
    };
  }

  private dispatchMessage(
    socket: ManagedSocket,
    msg: ReturnType<typeof InboundWsMessageSchema.parse>,
  ): void {
    try {
      switch (msg.type) {
        case "collab.ping": {
          sendJson(socket, {
            type: "collab.pong",
            ts: msg.ts ?? Date.now(),
          });
          return;
        }

        case "room.join": {
          const joinTs = Date.now();
          if (joinTs - socket.joinWindowStart > WS_JOIN_WINDOW_MS) {
            socket.joinWindowStart = joinTs;
            socket.joinCount = 1;
          } else {
            socket.joinCount += 1;
            if (socket.joinCount > WS_MAX_JOINS_PER_WINDOW) {
              sendJson(socket, {
                type: "collab.error",
                code: "RATE_LIMITED",
                message: "Too many room.join requests.",
              });
              return;
            }
          }

          if (socket.diagramId && socket.diagramId !== msg.diagramId) {
            this.cleanupSocket(socket);
          }

          const actor = this.buildVerifiedActor(
            socket,
            msg.clientId,
            msg.name,
            msg.color,
          );

          let existing = this.diagramService.findDiagram(msg.diagramId);
          if (!existing) {
            if (this.authRequired && socket.principal.kind === "anonymous") {
              throw new ForbiddenError(
                "Authentication is required to create or join a new diagram.",
              );
            }
            const target =
              this.authorizationService.resolveTargetWorkspaceForCreation(
                socket.principal,
              );
            existing = this.diagramService.createDiagram({
              id: msg.diagramId,
              workspaceId: target.workspaceId,
              ownerUserId: target.ownerUserId,
              name: "Untitled Diagram",
              database: "postgresql",
              actor,
            });
          }

          const { diagram: record, decision } =
            this.authorizationService.requireDiagramPermission(
              socket.principal,
              msg.diagramId,
              "read",
              msg.shareToken ?? socket.shareToken,
            );

          socket.diagramId = msg.diagramId;
          socket.clientId = msg.clientId;
          socket.canWrite = decision.canWrite;

          let roomSet = this.socketsByDiagram.get(msg.diagramId);
          if (!roomSet) {
            roomSet = new Set();
            this.socketsByDiagram.set(msg.diagramId, roomSet);
          }
          roomSet.add(socket);

          const participants = this.roomService.joinRoom({
            diagramId: msg.diagramId,
            sessionId: socket.sessionId,
            clientId: msg.clientId,
            actor,
          });

          const needsFullSync = msg.knownRevision !== record.revision;

          sendJson(socket, {
            type: "room.welcome",
            sessionId: socket.sessionId,
            diagramId: record.id,
            revision: record.revision,
            latestVersion: record.latestVersion,
            name: record.name,
            canWrite: decision.canWrite,
            role: decision.role,
            ...(needsFullSync ? { document: record.document } : {}),
            participants,
          });

          this.broadcastToRoom(
            msg.diagramId,
            {
              type: "room.presence",
              diagramId: msg.diagramId,
              participants,
            },
            (peer) => peer === socket,
          );
          return;
        }

        case "room.update_profile": {
          if (!socket.diagramId) return;
          // Authenticated users keep their verified displayName unless updated via /auth/profile
          const effectiveName =
            socket.principal.kind !== "anonymous"
              ? socket.principal.user.displayName
              : msg.name;
          const updated = this.roomService.updateProfile({
            diagramId: socket.diagramId,
            sessionId: socket.sessionId,
            name: effectiveName,
            color: msg.color,
          });
          if (updated) {
            this.broadcastToRoom(socket.diagramId, {
              type: "room.presence",
              diagramId: socket.diagramId,
              participants: this.roomService.listParticipants(socket.diagramId),
            });
          }
          return;
        }

        case "collab.awareness": {
          if (!socket.diagramId) return;
          const entry = this.roomService.updateAwareness({
            diagramId: socket.diagramId,
            sessionId: socket.sessionId,
            patch: {
              cursor: msg.cursor,
              selected: msg.selected,
              linking: msg.linking,
            },
          });
          if (entry) {
            this.broadcastToRoom(
              socket.diagramId,
              {
                type: "peer.awareness",
                diagramId: socket.diagramId,
                sessionId: entry.sessionId,
                clientId: entry.clientId,
                actor: entry.actor,
                awareness: entry.awareness,
              },
              (peer) => peer === socket,
            );
          }
          return;
        }

        case "collab.delta": {
          if (!socket.diagramId) {
            sendJson(socket, {
              type: "collab.error",
              code: "NOT_IN_ROOM",
              message: "Join a diagram room before sending deltas.",
            });
            return;
          }

          if (!socket.canWrite) {
            throw new ForbiddenError(
              "Read-only access: viewers cannot modify this diagram.",
            );
          }

          const participant = this.roomService.getParticipant(
            socket.diagramId,
            socket.sessionId,
          );
          const updated = this.diagramService.applyDelta({
            diagramId: socket.diagramId,
            delta: msg.delta,
            actor: participant?.actor,
            originClientId: socket.clientId,
          });

          sendJson(socket, {
            type: "collab.ack",
            diagramId: socket.diagramId,
            revision: updated.revision,
          });
          return;
        }
      }
    } catch (err) {
      const message =
        err instanceof DomainError
          ? err.message
          : "Collaboration operation failed.";
      const code = err instanceof DomainError ? err.code : "COLLAB_ERROR";
      sendJson(socket, { type: "collab.error", code, message });
    }
  }

  private cleanupSocket(socket: ManagedSocket): void {
    const diagramId = socket.diagramId;
    if (!diagramId) return;

    const roomSet = this.socketsByDiagram.get(diagramId);
    if (roomSet) {
      roomSet.delete(socket);
      if (roomSet.size === 0) {
        this.socketsByDiagram.delete(diagramId);
      }
    }

    const remaining = this.roomService.leaveRoom(diagramId, socket.sessionId);
    socket.diagramId = undefined;

    if (remaining.length > 0) {
      this.broadcastToRoom(diagramId, {
        type: "room.presence",
        diagramId,
        participants: remaining,
      });
    }
  }

  private broadcastToRoom(
    diagramId: string,
    payload: unknown,
    skipPredicate?: (sock: ManagedSocket) => boolean,
  ): void {
    const sockets = this.socketsByDiagram.get(diagramId);
    if (!sockets || sockets.size === 0) return;

    const serialized = JSON.stringify(payload);
    for (const sock of sockets) {
      if (skipPredicate?.(sock)) continue;
      if (sock.readyState === WebSocket.OPEN) {
        sock.send(serialized);
      }
    }
  }

  async close(): Promise<void> {
    clearInterval(this.heartbeatTimer);
    this.unsubscribeBus();
    await new Promise<void>((resolve) => {
      for (const client of this.wss.clients) {
        client.terminate();
      }
      this.wss.close(() => resolve());
    });
  }
}
