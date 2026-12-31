import {
  canApplyRevision,
  isVocabReviewStatus,
  MAX_VOCAB_LANGUAGE_LENGTH,
  nextRevision,
  normalizeTerm,
  type PublicId,
  VOCABULARY_SCHEMA_VERSION,
  type VocabularyEntryRecord,
  type VocabReviewStatus,
  validateVocabAiDefinition,
  validateVocabContext,
  validateVocabNote,
  validateVocabTerm,
} from "@lector/domain";
import type { AnnotationRepository } from "./annotation-ports.js";
import type { TombstoneDeleteResult } from "./annotation-use-cases.js";
import { type Actor, authorize } from "./authz.js";
import { ConflictError, NotFoundError, ValidationError } from "./errors.js";
import type { BookRepository, CursorPage } from "./library-ports.js";
import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT } from "./library-use-cases.js";
import type { Clock, IdGenerator, LoggerPort } from "./ports.js";
import type {
  ListVocabularyOptions,
  VocabularyEntryRepository,
  VocabularyEntryUpdatePatch,
} from "./vocabulary-ports.js";

function validatePageLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_PAGE_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_LIMIT) {
    throw new ValidationError(`Please choose between 1 and ${MAX_PAGE_LIMIT} items.`);
  }
  return limit;
}

function validateLanguage(language: string): string {
  const trimmed = language.trim();
  if (trimmed.length === 0) {
    throw new ValidationError("Please enter a language.");
  }
  if (trimmed.length > MAX_VOCAB_LANGUAGE_LENGTH) {
    throw new ValidationError("Language name is too long.");
  }
  return trimmed;
}

function requireValidTerm(term: string): string {
  const result = validateVocabTerm(term);
  if (!result.ok) {
    throw new ValidationError(result.reason);
  }
  return result.value;
}

function requireValidContext(context: string): string {
  const result = validateVocabContext(context);
  if (!result.ok) {
    throw new ValidationError(result.reason);
  }
  return result.value;
}

function requireValidNote(note: string): string {
  const result = validateVocabNote(note);
  if (!result.ok) {
    throw new ValidationError(result.reason);
  }
  return result.value;
}

function requireValidAiDefinition(aiDefinition: string): string {
  const result = validateVocabAiDefinition(aiDefinition.trim());
  if (!result.ok) {
    throw new ValidationError(result.reason);
  }
  return result.value;
}

export interface CreateVocabularyEntryDeps {
  readonly books: BookRepository;
  readonly annotations: AnnotationRepository;
  readonly vocabulary: VocabularyEntryRepository;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  readonly logger: LoggerPort;
}

export interface CreateVocabularyEntryInput {
  readonly actor: Actor;
  readonly publicId?: PublicId | undefined;
  readonly bookId?: PublicId | undefined;
  readonly term: string;
  readonly language?: string | undefined;
  readonly context?: string | undefined;
  readonly note?: string | undefined;
  readonly aiDefinition?: string | undefined;
  readonly sourceAnnotationId?: PublicId | undefined;
  readonly reviewStatus?: VocabReviewStatus | undefined;
}

export async function createVocabularyEntry(
  deps: CreateVocabularyEntryDeps,
  input: CreateVocabularyEntryInput,
): Promise<VocabularyEntryRecord> {
  authorize(input.actor, "vocabulary:create", { ownerId: input.actor?.userId });

  const term = requireValidTerm(input.term);
  const normalizedTerm = normalizeTerm(term);

  const reviewStatus = input.reviewStatus ?? "new";
  if (!isVocabReviewStatus(reviewStatus)) {
    throw new ValidationError(`Unsupported review status: ${reviewStatus}`);
  }

  const language = input.language !== undefined ? validateLanguage(input.language) : undefined;
  const context = input.context !== undefined ? requireValidContext(input.context) : undefined;
  const note = input.note !== undefined ? requireValidNote(input.note) : undefined;
  const aiDefinition =
    input.aiDefinition !== undefined ? requireValidAiDefinition(input.aiDefinition) : undefined;

  if (input.bookId !== undefined) {
    const book = await deps.books.findByPublicId(input.actor.userId, input.bookId);
    if (book === null) {
      throw new NotFoundError("Book not found");
    }
  }

  if (input.sourceAnnotationId !== undefined) {
    const annotation = await deps.annotations.findByPublicId(
      input.actor.userId,
      input.sourceAnnotationId,
      { includeDeleted: false },
    );
    if (annotation === null) {
      throw new NotFoundError("Source annotation not found");
    }
  }

  const publicId = input.publicId ?? deps.idGenerator.generate();
  if (input.publicId !== undefined) {
    const existing = await deps.vocabulary.findByPublicId(input.actor.userId, input.publicId, {
      includeDeleted: true,
    });
    if (existing !== null) {
      throw new ConflictError("This word is already saved.");
    }
  }

  const now = deps.clock.now();
  const entry: VocabularyEntryRecord = {
    publicId,
    ownerId: input.actor.userId,
    ...(input.bookId !== undefined ? { bookId: input.bookId } : {}),
    term,
    normalizedTerm,
    ...(language !== undefined ? { language } : {}),
    ...(context !== undefined ? { context } : {}),
    ...(note !== undefined ? { note } : {}),
    ...(aiDefinition !== undefined ? { aiDefinition } : {}),
    ...(input.sourceAnnotationId !== undefined
      ? { sourceAnnotationId: input.sourceAnnotationId }
      : {}),
    reviewStatus,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    revision: 1,
    schemaVersion: VOCABULARY_SCHEMA_VERSION,
  };

  const created = await deps.vocabulary.create(entry);
  deps.logger.info("vocabulary.created", { reviewStatus: created.reviewStatus });
  return created;
}

export interface GetVocabularyEntryDeps {
  readonly vocabulary: VocabularyEntryRepository;
}

export interface GetVocabularyEntryInput {
  readonly actor: Actor;
  readonly entryId: PublicId;
  readonly includeDeleted?: boolean | undefined;
}

export async function getVocabularyEntry(
  deps: GetVocabularyEntryDeps,
  input: GetVocabularyEntryInput,
): Promise<VocabularyEntryRecord> {
  authorize(input.actor, "vocabulary:read", { ownerId: input.actor?.userId });

  const entry = await deps.vocabulary.findByPublicId(input.actor.userId, input.entryId, {
    includeDeleted: input.includeDeleted ?? false,
  });
  if (entry === null) {
    throw new NotFoundError("We couldn't find that saved word.");
  }
  return entry;
}

export interface ListVocabularyEntriesDeps {
  readonly books: BookRepository;
  readonly vocabulary: VocabularyEntryRepository;
}

export interface ListVocabularyEntriesInput extends ListVocabularyOptions {
  readonly actor: Actor;
}

export async function listVocabularyEntries(
  deps: ListVocabularyEntriesDeps,
  input: ListVocabularyEntriesInput,
): Promise<CursorPage<VocabularyEntryRecord>> {
  authorize(input.actor, "vocabulary:read", { ownerId: input.actor?.userId });
  const limit = validatePageLimit(input.limit);

  if (input.bookId !== undefined) {
    const book = await deps.books.findByPublicId(input.actor.userId, input.bookId);
    if (book === null) {
      throw new NotFoundError("Book not found");
    }
  }

  if (input.reviewStatus !== undefined && !isVocabReviewStatus(input.reviewStatus)) {
    throw new ValidationError(`Unsupported review status: ${input.reviewStatus}`);
  }

  const normalizedQuery =
    input.query !== undefined && input.query.trim().length > 0
      ? normalizeTerm(input.query)
      : undefined;

  return deps.vocabulary.listByOwner(input.actor.userId, {
    ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
    limit,
    ...(input.bookId !== undefined ? { bookId: input.bookId } : {}),
    ...(input.reviewStatus !== undefined ? { reviewStatus: input.reviewStatus } : {}),
    ...(normalizedQuery !== undefined ? { query: normalizedQuery } : {}),
    includeDeleted: input.includeDeleted ?? false,
  });
}

export interface UpdateVocabularyEntryDeps {
  readonly books: BookRepository;
  readonly annotations: AnnotationRepository;
  readonly vocabulary: VocabularyEntryRepository;
  readonly clock: Clock;
  readonly logger: LoggerPort;
}

export interface UpdateVocabularyEntryInput {
  readonly actor: Actor;
  readonly entryId: PublicId;
  readonly baseRevision?: number | undefined;
  readonly bookId?: PublicId | undefined;
  readonly term?: string | undefined;
  readonly language?: string | undefined;
  readonly context?: string | undefined;
  readonly note?: string | undefined;
  readonly aiDefinition?: string | null | undefined;
  readonly sourceAnnotationId?: PublicId | undefined;
  readonly reviewStatus?: VocabReviewStatus | undefined;
}

export async function updateVocabularyEntry(
  deps: UpdateVocabularyEntryDeps,
  input: UpdateVocabularyEntryInput,
): Promise<VocabularyEntryRecord> {
  authorize(input.actor, "vocabulary:update", { ownerId: input.actor?.userId });

  const existing = await deps.vocabulary.findByPublicId(input.actor.userId, input.entryId, {
    includeDeleted: false,
  });
  if (existing === null) {
    throw new NotFoundError("We couldn't find that saved word.");
  }

  if (!canApplyRevision(existing.revision, input.baseRevision)) {
    throw new ConflictError("This word was updated on another device. Please refresh and try again.");
  }

  const term = input.term !== undefined ? requireValidTerm(input.term) : undefined;
  const normalizedTerm = term !== undefined ? normalizeTerm(term) : undefined;
  const language = input.language !== undefined ? validateLanguage(input.language) : undefined;
  const context = input.context !== undefined ? requireValidContext(input.context) : undefined;
  const note = input.note !== undefined ? requireValidNote(input.note) : undefined;
  const aiDefinition =
    input.aiDefinition === null
      ? null
      : input.aiDefinition !== undefined
        ? requireValidAiDefinition(input.aiDefinition)
        : undefined;

  if (input.reviewStatus !== undefined && !isVocabReviewStatus(input.reviewStatus)) {
    throw new ValidationError(`Unsupported review status: ${input.reviewStatus}`);
  }

  if (input.bookId !== undefined) {
    const book = await deps.books.findByPublicId(input.actor.userId, input.bookId);
    if (book === null) {
      throw new NotFoundError("Book not found");
    }
  }

  if (input.sourceAnnotationId !== undefined) {
    const annotation = await deps.annotations.findByPublicId(
      input.actor.userId,
      input.sourceAnnotationId,
      { includeDeleted: false },
    );
    if (annotation === null) {
      throw new NotFoundError("Source annotation not found");
    }
  }

  const patch: VocabularyEntryUpdatePatch & {
    readonly expectedRevision: number;
    readonly requireNotDeleted: true;
  } = {
    ...(input.bookId !== undefined ? { bookId: input.bookId } : {}),
    ...(term !== undefined ? { term } : {}),
    ...(normalizedTerm !== undefined ? { normalizedTerm } : {}),
    ...(language !== undefined ? { language } : {}),
    ...(context !== undefined ? { context } : {}),
    ...(note !== undefined ? { note } : {}),
    ...(aiDefinition !== undefined ? { aiDefinition } : {}),
    ...(input.sourceAnnotationId !== undefined
      ? { sourceAnnotationId: input.sourceAnnotationId }
      : {}),
    ...(input.reviewStatus !== undefined ? { reviewStatus: input.reviewStatus } : {}),
    revision: nextRevision(existing.revision),
    updatedAt: deps.clock.now(),
    expectedRevision: existing.revision,
    requireNotDeleted: true,
  };

  const updated = await deps.vocabulary.update(input.actor.userId, input.entryId, patch);
  if (updated === null) {
    throw new ConflictError(
      "This word was updated on another device. Please refresh and try again.",
    );
  }

  deps.logger.info("vocabulary.updated", {
    reviewStatus: updated.reviewStatus,
    revision: updated.revision,
  });
  return updated;
}

export interface DeleteVocabularyEntryDeps {
  readonly vocabulary: VocabularyEntryRepository;
  readonly clock: Clock;
  readonly logger: LoggerPort;
}

export interface DeleteVocabularyEntryInput {
  readonly actor: Actor;
  readonly entryId: PublicId;
  readonly baseRevision?: number | undefined;
}

/**
 * Soft-deletes a vocabulary entry by recording a tombstone (`deletedAt`) and incrementing `revision`.
 */
export async function deleteVocabularyEntry(
  deps: DeleteVocabularyEntryDeps,
  input: DeleteVocabularyEntryInput,
): Promise<TombstoneDeleteResult> {
  authorize(input.actor, "vocabulary:delete", { ownerId: input.actor?.userId });

  const existing = await deps.vocabulary.findByPublicId(input.actor.userId, input.entryId, {
    includeDeleted: false,
  });
  if (existing === null) {
    throw new NotFoundError("We couldn't find that saved word.");
  }

  if (!canApplyRevision(existing.revision, input.baseRevision)) {
    throw new ConflictError("This word was updated on another device. Please refresh and try again.");
  }

  const now = deps.clock.now();
  const patch: VocabularyEntryUpdatePatch & {
    readonly expectedRevision: number;
    readonly requireNotDeleted: true;
  } = {
    deletedAt: now,
    revision: nextRevision(existing.revision),
    updatedAt: now,
    expectedRevision: existing.revision,
    requireNotDeleted: true,
  };
  const updated = await deps.vocabulary.update(input.actor.userId, input.entryId, patch);
  if (updated === null) {
    throw new ConflictError(
      "This word was updated on another device. Please refresh and try again.",
    );
  }

  deps.logger.info("vocabulary.deleted", { revision: updated.revision });
  return {
    deleted: true,
    publicId: updated.publicId,
    deletedAt: now,
    revision: updated.revision,
  };
}
