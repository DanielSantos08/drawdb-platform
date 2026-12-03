import type {
  DomainEvent,
  DomainEventHandler,
} from "../../domain/events/domainEvents.js";
import type { IDomainEventBus } from "../../domain/ports/repositories.js";

export class InMemoryDomainEventBus implements IDomainEventBus {
  private readonly handlers = new Set<DomainEventHandler>();

  publish(event: DomainEvent): void {
    for (const handler of this.handlers) {
      try {
        handler(event);
      } catch (err) {
        console.error("[DomainEventBus] Subscriber error:", err);
      }
    }
  }

  subscribe(handler: DomainEventHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }
}
