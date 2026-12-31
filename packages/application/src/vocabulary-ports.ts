import type { PublicId, VocabularyEntryRecord, VocabReviewStatus } from "@lector/domain";
import type { CursorPage } from "./library-ports.js";

export interface ListVocabularyOptions {
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
  readonly bookId?: PublicId | undefined;
  readonly reviewStatus?: VocabReviewStatus | undefined;
  readonly query?: string | undefined;
  readonly includeDeleted?: boolean | undefined;
}

/** Allowed mutable fields for owner-scoped vocabulary updates (no SRS scheduling fields per D-17). */
export interface VocabularyEntryUpdatePatch {
  readonly bookId?: PublicId | undefined;
  readonly term?: string | undefined;
  readonly normalizedTerm?: string | undefined;
  readonly language?: string | undefined;
  readonly context?: string | undefined;
  readonly note?: string | undefined;
  readonly aiDefinition?: string | null | undefined;
  readonly sourceAnnotationId?: PublicId | undefined;
  readonly reviewStatus?: VocabReviewStatus | undefined;
  readonly deletedAt?: Date | null | undefined;
  readonly revision: number;
  readonly updatedAt: Date;
  readonly expectedRevision?: number | undefined;
  readonly requireNotDeleted?: boolean | undefined;
}

export interface FindVocabularyOptions {
  readonly includeDeleted?: boolean | undefined;
}

export interface VocabularyEntryRepository {
  listByOwner(
    ownerId: PublicId,
    options?: ListVocabularyOptions,
  ): Promise<CursorPage<VocabularyEntryRecord>>;
  findByPublicId(
    ownerId: PublicId,
    entryId: PublicId,
    options?: FindVocabularyOptions,
  ): Promise<VocabularyEntryRecord | null>;
  create(entry: VocabularyEntryRecord): Promise<VocabularyEntryRecord>;
  update(
    ownerId: PublicId,
    entryId: PublicId,
    patch: VocabularyEntryUpdatePatch,
  ): Promise<VocabularyEntryRecord | null>;
}
