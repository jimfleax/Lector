import type { DevicePlatform, PublicId, UserStatus } from "@lector/domain";
import { ForbiddenError, UnauthorizedError } from "./errors.js";

/** Verified authenticated actor derived strictly from a server-side session. */
export interface Actor {
  readonly userId: PublicId;
  readonly sessionId: PublicId;
  readonly status: UserStatus;
  readonly platform: DevicePlatform;
}

export type AuthzAction =
  | "user:read_self"
  | "user:update_self"
  | "session:revoke_self"
  | "book:read"
  | "book:create"
  | "book:update"
  | "book:delete"
  | "book_preferences:read"
  | "book_preferences:update"
  | "collection:read"
  | "collection:create"
  | "collection:update"
  | "collection:delete"
  | "collection_membership:write"
  | "progress:read"
  | "progress:write"
  | "annotation:read"
  | "annotation:create"
  | "annotation:update"
  | "annotation:delete"
  | "vocabulary:read"
  | "vocabulary:create"
  | "vocabulary:update"
  | "vocabulary:delete"
  | "activity:read"
  | "activity:write"
  | "goal:read"
  | "goal:write";

export interface AuthzResource {
  readonly ownerId?: PublicId | undefined;
}

const OWNER_SCOPED_ACTIONS: ReadonlySet<string> = new Set<AuthzAction>([
  "user:read_self",
  "user:update_self",
  "session:revoke_self",
  "book:read",
  "book:create",
  "book:update",
  "book:delete",
  "book_preferences:read",
  "book_preferences:update",
  "collection:read",
  "collection:create",
  "collection:update",
  "collection:delete",
  "collection_membership:write",
  "progress:read",
  "progress:write",
  "annotation:read",
  "annotation:create",
  "annotation:update",
  "annotation:delete",
  "vocabulary:read",
  "vocabulary:create",
  "vocabulary:update",
  "vocabulary:delete",
  "activity:read",
  "activity:write",
  "goal:read",
  "goal:write",
]);

/**
 * Centralized deny-by-default authorization check.
 * `ownerId` must originate from a verified session or persisted resource, never client input.
 */
export function authorize(
  actor: Actor | null | undefined,
  action: AuthzAction,
  resource?: AuthzResource,
): void {
  if (actor === null || actor === undefined) {
    throw new UnauthorizedError("Authentication required");
  }

  if (actor.status !== "active") {
    throw new ForbiddenError("Account is not active");
  }

  if (!OWNER_SCOPED_ACTIONS.has(action)) {
    throw new ForbiddenError("Action not permitted");
  }

  const ownerId = resource?.ownerId;
  if (ownerId === undefined || ownerId.length === 0) {
    throw new ForbiddenError("Resource owner is required");
  }

  if (ownerId !== actor.userId) {
    throw new ForbiddenError("Cross-user access denied");
  }
}
