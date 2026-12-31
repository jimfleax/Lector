import {
  ANNOTATION_SCHEMA_VERSION,
  type AnchorState,
  type AnnotationRecord,
  type AnnotationType,
  canApplyRevision,
  defaultColorForAnnotationType,
  type HighlightColor,
  isAnchorState,
  isAnnotationType,
  isHighlightColor,
  nextRevision,
  type PublicId,
  validateAnnotationNote,
  validateAnnotationSelectedText,
} from "@lector/domain";
import type {
  AnnotationRepository,
  AnnotationUpdatePatch,
  ListAnnotationsOptions,
} from "./annotation-ports.js";
import { type Actor, authorize } from "./authz.js";
import { ConflictError, NotFoundError, ValidationError } from "./errors.js";
import type { BookRepository, CursorPage } from "./library-ports.js";
import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT } from "./library-use-cases.js";
import type { Clock, IdGenerator, LoggerPort } from "./ports.js";

function validatePageLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_PAGE_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_LIMIT) {
    throw new ValidationError(`Please choose between 1 and ${MAX_PAGE_LIMIT} items.`);
  }
  return limit;
}

function validateLocation(location: Readonly<Record<string, unknown>>): void {
  if (location === null || typeof location !== "object" || Array.isArray(location)) {
    throw new ValidationError("We couldn't save the highlight location. Please try again.");
  }
}

function validateAnchorConfidence(confidence: number | undefined): void {
  if (
    confidence !== undefined &&
    (!Number.isFinite(confidence) || confidence < 0 || confidence > 1)
  ) {
    throw new ValidationError("Highlight position details look invalid.");
  }
}

function requireValidSelectedText(selectedText: string): string {
  const result = validateAnnotationSelectedText(selectedText);
  if (!result.ok) {
    throw new ValidationError(result.reason);
  }
  return result.value;
}

function requireValidNote(note: string): string {
  const result = validateAnnotationNote(note);
  if (!result.ok) {
    throw new ValidationError(result.reason);
  }
  return result.value;
}

export interface TombstoneDeleteResult {
  readonly deleted: true;
  readonly publicId: PublicId;
  readonly deletedAt: Date;
  readonly revision: number;
}

export interface CreateAnnotationDeps {
  readonly books: BookRepository;
  readonly annotations: AnnotationRepository;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  readonly logger: LoggerPort;
}

export interface CreateAnnotationInput {
  readonly actor: Actor;
  readonly publicId?: PublicId | undefined;
  readonly bookId: PublicId;
  readonly type: AnnotationType;
  readonly selectedText?: string | undefined;
  readonly note?: string | undefined;
  readonly location: Readonly<Record<string, unknown>>;
  readonly color?: HighlightColor | undefined;
  readonly anchorState?: AnchorState | undefined;
  readonly anchorConfidence?: number | undefined;
}

export async function createAnnotation(
  deps: CreateAnnotationDeps,
  input: CreateAnnotationInput,
): Promise<AnnotationRecord> {
  authorize(input.actor, "annotation:create", { ownerId: input.actor?.userId });

  const book = await deps.books.findByPublicId(input.actor.userId, input.bookId);
  if (book === null) {
    throw new NotFoundError("Book not found");
  }

  if (!isAnnotationType(input.type)) {
    throw new ValidationError(`Unsupported annotation type: ${input.type}`);
  }

  const color = input.color ?? defaultColorForAnnotationType(input.type);
  if (!isHighlightColor(color)) {
    throw new ValidationError(`Unsupported highlight color: ${color}`);
  }

  const anchorState = input.anchorState ?? "resolved";
  if (!isAnchorState(anchorState)) {
    throw new ValidationError(`Unsupported anchor state: ${anchorState}`);
  }

  validateLocation(input.location);
  validateAnchorConfidence(input.anchorConfidence);

  const selectedText =
    input.selectedText !== undefined ? requireValidSelectedText(input.selectedText) : undefined;
  const note = input.note !== undefined ? requireValidNote(input.note) : undefined;

  const publicId = input.publicId ?? deps.idGenerator.generate();
  if (input.publicId !== undefined) {
    const existing = await deps.annotations.findByPublicId(input.actor.userId, input.publicId, {
      includeDeleted: true,
    });
    if (existing !== null) {
      throw new ConflictError("This highlight was already saved.");
    }
  }

  const now = deps.clock.now();
  const record: AnnotationRecord = {
    publicId,
    ownerId: input.actor.userId,
    bookId: input.bookId,
    type: input.type,
    ...(selectedText !== undefined ? { selectedText } : {}),
    ...(note !== undefined ? { note } : {}),
    location: input.location,
    color,
    anchorState,
    ...(input.anchorConfidence !== undefined ? { anchorConfidence: input.anchorConfidence } : {}),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    revision: 1,
    schemaVersion: ANNOTATION_SCHEMA_VERSION,
  };

  const created = await deps.annotations.create(record);
  deps.logger.info("annotation.created", { type: created.type, color: created.color });
  return created;
}

export interface GetAnnotationDeps {
  readonly annotations: AnnotationRepository;
}

export interface GetAnnotationInput {
  readonly actor: Actor;
  readonly annotationId: PublicId;
  readonly includeDeleted?: boolean | undefined;
}

export async function getAnnotation(
  deps: GetAnnotationDeps,
  input: GetAnnotationInput,
): Promise<AnnotationRecord> {
  authorize(input.actor, "annotation:read", { ownerId: input.actor?.userId });

  const annotation = await deps.annotations.findByPublicId(input.actor.userId, input.annotationId, {
    includeDeleted: input.includeDeleted ?? false,
  });
  if (annotation === null) {
    throw new NotFoundError("Annotation not found");
  }
  return annotation;
}

export interface ListAnnotationsDeps {
  readonly books: BookRepository;
  readonly annotations: AnnotationRepository;
}

export interface ListAnnotationsInput extends ListAnnotationsOptions {
  readonly actor: Actor;
}

export async function listAnnotations(
  deps: ListAnnotationsDeps,
  input: ListAnnotationsInput,
): Promise<CursorPage<AnnotationRecord>> {
  authorize(input.actor, "annotation:read", { ownerId: input.actor?.userId });
  const limit = validatePageLimit(input.limit);

  if (input.bookId !== undefined) {
    const book = await deps.books.findByPublicId(input.actor.userId, input.bookId);
    if (book === null) {
      throw new NotFoundError("Book not found");
    }
  }

  if (input.type !== undefined && !isAnnotationType(input.type)) {
    throw new ValidationError(`Unsupported annotation type: ${input.type}`);
  }

  if (input.anchorState !== undefined && !isAnchorState(input.anchorState)) {
    throw new ValidationError(`Unsupported anchor state: ${input.anchorState}`);
  }

  return deps.annotations.listByOwner(input.actor.userId, {
    ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
    limit,
    ...(input.bookId !== undefined ? { bookId: input.bookId } : {}),
    ...(input.type !== undefined ? { type: input.type } : {}),
    ...(input.anchorState !== undefined ? { anchorState: input.anchorState } : {}),
    ...(input.query !== undefined ? { query: input.query } : {}),
    includeDeleted: input.includeDeleted ?? false,
  });
}

export interface UpdateAnnotationDeps {
  readonly annotations: AnnotationRepository;
  readonly clock: Clock;
  readonly logger: LoggerPort;
}

export interface UpdateAnnotationInput {
  readonly actor: Actor;
  readonly annotationId: PublicId;
  readonly baseRevision?: number | undefined;
  readonly selectedText?: string | undefined;
  readonly note?: string | undefined;
  readonly location?: Readonly<Record<string, unknown>> | undefined;
  readonly color?: HighlightColor | undefined;
  readonly anchorState?: AnchorState | undefined;
  readonly anchorConfidence?: number | undefined;
}

export async function updateAnnotation(
  deps: UpdateAnnotationDeps,
  input: UpdateAnnotationInput,
): Promise<AnnotationRecord> {
  authorize(input.actor, "annotation:update", { ownerId: input.actor?.userId });

  const existing = await deps.annotations.findByPublicId(input.actor.userId, input.annotationId, {
    includeDeleted: false,
  });
  if (existing === null) {
    throw new NotFoundError("Annotation not found");
  }

  if (!canApplyRevision(existing.revision, input.baseRevision)) {
    throw new ConflictError("This highlight was updated on another device. Please refresh and try again.");
  }

  if (input.location !== undefined) {
    validateLocation(input.location);
  }
  if (input.color !== undefined && !isHighlightColor(input.color)) {
    throw new ValidationError(`Unsupported highlight color: ${input.color}`);
  }
  if (input.anchorState !== undefined && !isAnchorState(input.anchorState)) {
    throw new ValidationError(`Unsupported anchor state: ${input.anchorState}`);
  }
  validateAnchorConfidence(input.anchorConfidence);

  const selectedText =
    input.selectedText !== undefined ? requireValidSelectedText(input.selectedText) : undefined;
  const note = input.note !== undefined ? requireValidNote(input.note) : undefined;

  const patch: AnnotationUpdatePatch & {
    readonly expectedRevision: number;
    readonly requireNotDeleted: true;
  } = {
    ...(selectedText !== undefined ? { selectedText } : {}),
    ...(note !== undefined ? { note } : {}),
    ...(input.location !== undefined ? { location: input.location } : {}),
    ...(input.color !== undefined ? { color: input.color } : {}),
    ...(input.anchorState !== undefined ? { anchorState: input.anchorState } : {}),
    ...(input.anchorConfidence !== undefined ? { anchorConfidence: input.anchorConfidence } : {}),
    revision: nextRevision(existing.revision),
    updatedAt: deps.clock.now(),
    expectedRevision: existing.revision,
    requireNotDeleted: true,
  };

  const updated = await deps.annotations.update(input.actor.userId, input.annotationId, patch);
  if (updated === null) {
    throw new ConflictError(
      "This highlight was updated on another device. Please refresh and try again.",
    );
  }

  deps.logger.info("annotation.updated", {
    type: updated.type,
    revision: updated.revision,
    anchorState: updated.anchorState,
  });
  return updated;
}

export interface DeleteAnnotationDeps {
  readonly annotations: AnnotationRepository;
  readonly clock: Clock;
  readonly logger: LoggerPort;
}

export interface DeleteAnnotationInput {
  readonly actor: Actor;
  readonly annotationId: PublicId;
  readonly baseRevision?: number | undefined;
}

/**
 * Soft-deletes an annotation by recording a tombstone (`deletedAt`) and incrementing `revision`.
 */
export async function deleteAnnotation(
  deps: DeleteAnnotationDeps,
  input: DeleteAnnotationInput,
): Promise<TombstoneDeleteResult> {
  authorize(input.actor, "annotation:delete", { ownerId: input.actor?.userId });

  const existing = await deps.annotations.findByPublicId(input.actor.userId, input.annotationId, {
    includeDeleted: false,
  });
  if (existing === null) {
    throw new NotFoundError("Annotation not found");
  }

  if (!canApplyRevision(existing.revision, input.baseRevision)) {
    throw new ConflictError("This highlight was updated on another device. Please refresh and try again.");
  }

  const now = deps.clock.now();
  const patch: AnnotationUpdatePatch & {
    readonly expectedRevision: number;
    readonly requireNotDeleted: true;
  } = {
    deletedAt: now,
    revision: nextRevision(existing.revision),
    updatedAt: now,
    expectedRevision: existing.revision,
    requireNotDeleted: true,
  };
  const updated = await deps.annotations.update(input.actor.userId, input.annotationId, patch);
  if (updated === null) {
    throw new ConflictError(
      "This highlight was updated on another device. Please refresh and try again.",
    );
  }

  deps.logger.info("annotation.deleted", { revision: updated.revision });
  return {
    deleted: true,
    publicId: updated.publicId,
    deletedAt: now,
    revision: updated.revision,
  };
}
