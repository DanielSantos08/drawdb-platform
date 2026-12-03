import { getActiveShareTokenFromUrl } from "../api/diagramApiClient";

function resolveWsUrl() {
  const configured = import.meta.env.VITE_PLATFORM_WS_URL;
  const shareToken = getActiveShareTokenFromUrl();
  const base =
    configured ||
    `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}/ws`;

  if (!shareToken) return base;
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}shareToken=${encodeURIComponent(shareToken)}`;
}

export class RealtimeCollabClient {
  constructor({ getIdentity, onEvent, onStatusChange }) {
    this.getIdentity = getIdentity;
    this.onEvent = onEvent;
    this.onStatusChange = onStatusChange;

    this.socket = null;
    this.activeDiagramId = null;
    this.knownRevision = undefined;
    this.disposed = false;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.pendingDeltas = [];

    this.lastAwarenessSentAt = 0;
    this.queuedAwareness = null;
    this.awarenessTimer = null;
  }

  connectToDiagram(diagramId, knownRevision) {
    if (!diagramId) {
      this.leaveDiagram();
      return;
    }

    const switchingRoom = this.activeDiagramId !== diagramId;
    this.activeDiagramId = diagramId;
    if (typeof knownRevision === "number") {
      this.knownRevision = knownRevision;
    } else if (switchingRoom) {
      this.knownRevision = undefined;
      this.pendingDeltas = [];
    }

    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      if (switchingRoom) {
        this.sendJoin();
      }
      return;
    }

    if (this.socket && this.socket.readyState === WebSocket.CONNECTING) {
      return;
    }

    this.openSocket();
  }

  leaveDiagram() {
    this.activeDiagramId = null;
    this.knownRevision = undefined;
    this.pendingDeltas = [];
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      const sock = this.socket;
      this.socket = null;
      sock.close();
    }
    this.onStatusChange?.("idle");
  }

  updateKnownRevision(revision) {
    if (typeof revision === "number") {
      this.knownRevision = revision;
    }
  }

  sendProfileUpdate(identity) {
    this.sendRaw({
      type: "room.update_profile",
      name: identity.name,
      color: identity.color,
    });
  }

  sendDelta(delta) {
    if (!this.activeDiagramId) return;
    const envelope = { type: "collab.delta", delta };
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.sendRaw(envelope);
    } else {
      this.pendingDeltas.push(envelope);
      if (this.pendingDeltas.length > 100) {
        this.pendingDeltas.shift();
      }
    }
  }

  sendAwareness(patch) {
    if (!this.activeDiagramId) return;
    this.queuedAwareness = { ...(this.queuedAwareness || {}), ...patch };

    const now = performance.now();
    const elapsed = now - this.lastAwarenessSentAt;
    const throttleMs = 45;

    if (elapsed >= throttleMs) {
      this.flushAwareness();
    } else if (!this.awarenessTimer) {
      this.awarenessTimer = setTimeout(
        () => this.flushAwareness(),
        throttleMs - elapsed,
      );
    }
  }

  flushAwareness() {
    if (this.awarenessTimer) {
      clearTimeout(this.awarenessTimer);
      this.awarenessTimer = null;
    }
    if (!this.queuedAwareness) return;
    const payload = this.queuedAwareness;
    this.queuedAwareness = null;
    this.lastAwarenessSentAt = performance.now();

    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.sendRaw({
        type: "collab.awareness",
        ...payload,
      });
    }
  }

  openSocket() {
    if (this.disposed || !this.activeDiagramId) return;

    this.onStatusChange?.(
      this.reconnectAttempts > 0 ? "reconnecting" : "connecting",
    );

    const ws = new WebSocket(resolveWsUrl());
    this.socket = ws;

    ws.addEventListener("open", () => {
      if (this.socket !== ws) return;
      this.reconnectAttempts = 0;
      this.onStatusChange?.("connected");
      this.sendJoin();

      while (this.pendingDeltas.length > 0) {
        const msg = this.pendingDeltas.shift();
        this.sendRaw(msg);
      }
    });

    ws.addEventListener("message", (evt) => {
      if (this.socket !== ws) return;
      try {
        const parsed = JSON.parse(evt.data);
        if (typeof parsed?.revision === "number") {
          this.knownRevision = parsed.revision;
        }
        this.onEvent?.(parsed);
      } catch {
        // Ignore malformed frames
      }
    });

    ws.addEventListener("close", () => {
      if (this.socket !== ws) return;
      this.socket = null;
      if (!this.disposed && this.activeDiagramId) {
        this.onStatusChange?.("reconnecting");
        this.scheduleReconnect();
      } else {
        this.onStatusChange?.("idle");
      }
    });

    ws.addEventListener("error", () => {
      // Handled by close listener
    });
  }

  sendJoin() {
    if (!this.activeDiagramId) return;
    const identity = this.getIdentity();
    const shareToken = getActiveShareTokenFromUrl();
    this.sendRaw({
      type: "room.join",
      diagramId: this.activeDiagramId,
      clientId: identity.clientId,
      name: identity.name,
      color: identity.color,
      ...(shareToken ? { shareToken } : {}),
      ...(typeof this.knownRevision === "number"
        ? { knownRevision: this.knownRevision }
        : {}),
    });
  }

  sendRaw(obj) {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(obj));
    }
  }

  scheduleReconnect() {
    if (this.reconnectTimer || this.disposed || !this.activeDiagramId) return;
    const delay = Math.min(5000, 500 * 2 ** this.reconnectAttempts);
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delay);
  }

  dispose() {
    this.disposed = true;
    if (this.awarenessTimer) clearTimeout(this.awarenessTimer);
    this.leaveDiagram();
  }
}
