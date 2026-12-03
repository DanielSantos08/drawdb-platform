import type { ActorIdentity } from "../domain/entities/diagram.js";

export interface CursorPoint {
  x: number;
  y: number;
}

export interface LinkingVector {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

export interface SelectedEntityRef {
  element: number | string;
  id: string | number | null;
}

export interface CollaboratorAwareness {
  cursor: CursorPoint | null;
  selected: SelectedEntityRef | null;
  linking: LinkingVector | null;
  updatedAt: number;
}

export interface CollaboratorPresence {
  sessionId: string;
  clientId: string;
  actor: ActorIdentity;
  awareness: CollaboratorAwareness;
  joinedAt: string;
}

export class CollaborationRoomService {
  private readonly rooms = new Map<string, Map<string, CollaboratorPresence>>();

  joinRoom(params: {
    diagramId: string;
    sessionId: string;
    clientId: string;
    actor: ActorIdentity;
  }): CollaboratorPresence[] {
    let room = this.rooms.get(params.diagramId);
    if (!room) {
      room = new Map();
      this.rooms.set(params.diagramId, room);
    }

    room.set(params.sessionId, {
      sessionId: params.sessionId,
      clientId: params.clientId,
      actor: params.actor,
      awareness: {
        cursor: null,
        selected: null,
        linking: null,
        updatedAt: Date.now(),
      },
      joinedAt: new Date().toISOString(),
    });

    return this.listParticipants(params.diagramId);
  }

  leaveRoom(diagramId: string, sessionId: string): CollaboratorPresence[] {
    const room = this.rooms.get(diagramId);
    if (!room) return [];

    room.delete(sessionId);
    if (room.size === 0) {
      this.rooms.delete(diagramId);
      return [];
    }

    return this.listParticipants(diagramId);
  }

  updateProfile(params: {
    diagramId: string;
    sessionId: string;
    name: string;
    color?: string;
  }): CollaboratorPresence | null {
    const entry = this.rooms.get(params.diagramId)?.get(params.sessionId);
    if (!entry) return null;

    entry.actor = {
      ...entry.actor,
      name: params.name.trim() || entry.actor.name,
      ...(params.color ? { color: params.color } : {}),
    };

    return entry;
  }

  updateAwareness(params: {
    diagramId: string;
    sessionId: string;
    patch: Partial<Omit<CollaboratorAwareness, "updatedAt">>;
  }): CollaboratorPresence | null {
    const entry = this.rooms.get(params.diagramId)?.get(params.sessionId);
    if (!entry) return null;

    if (params.patch.cursor !== undefined) {
      entry.awareness.cursor = params.patch.cursor;
    }
    if (params.patch.selected !== undefined) {
      entry.awareness.selected = params.patch.selected;
    }
    if (params.patch.linking !== undefined) {
      entry.awareness.linking = params.patch.linking;
    }
    entry.awareness.updatedAt = Date.now();

    return entry;
  }

  getParticipant(
    diagramId: string,
    sessionId: string,
  ): CollaboratorPresence | null {
    return this.rooms.get(diagramId)?.get(sessionId) ?? null;
  }

  listParticipants(diagramId: string): CollaboratorPresence[] {
    const room = this.rooms.get(diagramId);
    return room ? [...room.values()] : [];
  }

  getActiveRoomCount(): number {
    return this.rooms.size;
  }
}
