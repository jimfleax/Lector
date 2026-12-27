import { ConflictError } from "@lector/application";

export function isDuplicateKeyError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  return (error as { code?: unknown }).code === 11000;
}

export function translatePersistenceError(error: unknown, conflictMessage: string): never {
  if (isDuplicateKeyError(error)) {
    throw new ConflictError(conflictMessage);
  }
  throw error;
}
