export class DomainError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly statusCode: number = 400,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "DomainError";
  }
}

export class AuthenticationRequiredError extends DomainError {
  constructor(message = "Authentication is required to access this resource.") {
    super(message, "AUTH_REQUIRED", 401);
  }
}

export class InvalidCredentialsError extends DomainError {
  constructor(message = "Invalid credentials.") {
    super(message, "INVALID_CREDENTIALS", 401);
  }
}

export class ForbiddenError extends DomainError {
  constructor(message = "You do not have permission to perform this action.") {
    super(message, "FORBIDDEN", 403);
  }
}

export class ConflictResourceError extends DomainError {
  constructor(message: string) {
    super(message, "RESOURCE_CONFLICT", 409);
  }
}

export class RateLimitExceededError extends DomainError {
  constructor(retryAfterSeconds: number) {
    super(
      `Too many attempts. Try again in ${retryAfterSeconds}s.`,
      "RATE_LIMIT_EXCEEDED",
      429,
      { retryAfterSeconds },
    );
  }
}

export class NotFoundError extends DomainError {
  constructor(message = "Resource not found.") {
    super(message, "NOT_FOUND", 404);
  }
}

export class DiagramNotFoundError extends DomainError {
  constructor(diagramId: string) {
    super(`Diagram "${diagramId}" was not found.`, "DIAGRAM_NOT_FOUND", 404);
  }
}

export class RevisionNotFoundError extends DomainError {
  constructor(diagramId: string, revisionId: string) {
    super(
      `Revision "${revisionId}" was not found for diagram "${diagramId}".`,
      "REVISION_NOT_FOUND",
      404,
    );
  }
}

export class OptimisticConcurrencyError extends DomainError {
  constructor(
    diagramId: string,
    expectedRevision: number,
    actualRevision: number,
    currentSnapshot?: unknown,
  ) {
    super(
      `Revision conflict on diagram "${diagramId}" (expected ${expectedRevision}, actual ${actualRevision}).`,
      "REVISION_CONFLICT",
      409,
      currentSnapshot,
    );
  }
}

export class SchemaValidationError extends DomainError {
  constructor(message: string, details?: unknown) {
    super(message, "SCHEMA_VALIDATION_ERROR", 422, details);
  }
}
