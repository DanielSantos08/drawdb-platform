import type {
  ActorIdentity,
  DiagramDocument,
  RevisionSource,
} from "../entities/diagram.js";
import type { DiagramDelta } from "../commands/deltaReducer.js";

export type DomainEvent =
  | {
      type: "diagram.delta_applied";
      diagramId: string;
      revision: number;
      name: string;
      delta: DiagramDelta;
      actor: ActorIdentity;
      originClientId?: string;
      occurredAt: string;
    }
  | {
      type: "diagram.snapshot_replaced";
      diagramId: string;
      revision: number;
      name: string;
      document: DiagramDocument;
      source: RevisionSource;
      summary: string;
      actor: ActorIdentity;
      originClientId?: string;
      occurredAt: string;
    }
  | {
      type: "diagram.deleted";
      diagramId: string;
      actor: ActorIdentity;
      occurredAt: string;
    }
  | {
      type: "diagram.version_created";
      diagramId: string;
      versionNumber: number;
      revision: number;
      revisionId: string;
      summary: string;
      actor: ActorIdentity;
      occurredAt: string;
    }
  | {
      type: "diagram.ai_status";
      diagramId: string;
      active: boolean;
      toolName: string;
      actor: ActorIdentity;
      occurredAt: string;
    };

export type DomainEventHandler = (event: DomainEvent) => void;
