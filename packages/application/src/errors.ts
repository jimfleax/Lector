/**
 * Typed application error hierarchy.
 * Pure TypeScript — zero framework or infrastructure dependencies.
 */

export type AppErrorCode =
  "UNAUTHORIZED" | "FORBIDDEN" | "NOT_FOUND" | "VALIDATION_ERROR" | "CONFLICT";

export abstract class AppError extends Error {
  abstract readonly code: AppErrorCode;
  abstract readonly statusCode: number;

  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class UnauthorizedError extends AppError {
  readonly code = "UNAUTHORIZED" as const;
  readonly statusCode = 401;
}

export class ForbiddenError extends AppError {
  readonly code = "FORBIDDEN" as const;
  readonly statusCode = 403;
}

export class NotFoundError extends AppError {
  readonly code = "NOT_FOUND" as const;
  readonly statusCode = 404;
}

export class ValidationError extends AppError {
  readonly code = "VALIDATION_ERROR" as const;
  readonly statusCode = 400;
}

export class ConflictError extends AppError {
  readonly code = "CONFLICT" as const;
  readonly statusCode = 409;
}

export class DuplicateBookError extends ConflictError {
  readonly existingBookId?: string | undefined;

  constructor(
    message = "A book with identical file content already exists in your library",
    existingBookId?: string | undefined,
  ) {
    super(message);
    this.existingBookId = existingBookId;
  }
}
