import type {
  AccountDeletionStatusResult,
  NullableAccountDeletionStatusResult,
  PublicDeletionJob,
  StartAccountDeletionResult,
  UserInterestsResult,
} from "@lector/application";
import type {
  BookReview,
  DeletionJob,
  DeletionStatusData,
  DiscoverySuggestionsData,
  ExportJob,
  InterestsData,
  StartDeletionResponseData,
} from "@lector/contracts";
import type { BookReviewRecord, DiscoverySuggestion, ExportJobRecord } from "@lector/domain";

export function toInterestsDataDto(result: UserInterestsResult): InterestsData {
  return {
    selectedInterestIds: [...result.interests],
    taxonomy: result.availableInterests.map((item) => ({
      id: item.id,
      label: item.label,
      category: item.category,
    })),
  };
}

export function toDiscoverySuggestionsDataDto(
  catalogVersion: string,
  selectedInterestIds: readonly string[],
  suggestions: readonly DiscoverySuggestion[],
): DiscoverySuggestionsData {
  return {
    catalogVersion,
    selectedInterestIds: [...selectedInterestIds],
    suggestions: suggestions.map((item) => {
      const dto: DiscoverySuggestionsData["suggestions"][number] = {
        id: item.id,
        title: item.title,
        authors: [...item.authors],
        summary: item.summary,
        language: item.language,
        format: item.format,
        interestIds: [...item.interestIds],
        publicDomain: item.publicDomain,
      };
      if (item.sourceUrl !== undefined) {
        dto.sourceUrl = item.sourceUrl;
      }
      return dto;
    }),
  };
}

/**
 * Maps a domain BookReviewRecord to the public BookReview DTO.
 * Strips ownerId cleanly.
 */
export function toBookReviewDto(record: BookReviewRecord): BookReview {
  const dto: BookReview = {
    publicId: record.publicId,
    bookId: record.bookId,
    rating: record.rating,
    isPrivate: true,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    schemaVersion: record.schemaVersion,
  };
  if (record.note !== undefined) {
    dto.note = record.note;
  }
  return dto;
}

/**
 * Maps a domain ExportJobRecord to the public ExportJob DTO.
 * Strips ownerId cleanly.
 */
export function toExportJobDto(record: ExportJobRecord): ExportJob {
  const counts: ExportJob["counts"] = {
    books: record.counts.books,
    collections: record.counts.collections,
    progress: record.counts.progress,
    annotations: record.counts.annotations,
    vocabulary: record.counts.vocabulary,
    reviews: record.counts.reviews,
    goals: record.counts.goals,
    sessions: record.counts.sessions,
  };
  if (record.counts.aiHistory !== undefined) {
    counts.aiHistory = record.counts.aiHistory;
  }

  const dto: ExportJob = {
    publicId: record.publicId,
    state: record.state,
    counts,
    excludesCommercialBinaries: true,
    includeAiHistory: record.includeAiHistory,
    createdAt: record.createdAt.toISOString(),
  };
  if (record.byteSize !== undefined) {
    dto.byteSize = record.byteSize;
  }
  if (record.completedAt !== undefined) {
    dto.completedAt = record.completedAt.toISOString();
  }
  if (record.errorCode !== undefined) {
    dto.errorCode = record.errorCode;
  }
  return dto;
}

/**
 * Maps a PublicDeletionJob (already omitting resumeTokenHash) to the public DeletionJob DTO.
 * Never exposes accountId, resumeTokenHash, or resumeTokenExpiresAt.
 */
export function toDeletionJobDto(job: PublicDeletionJob): DeletionJob {
  const dto: DeletionJob = {
    publicId: job.publicId,
    state: job.state,
    confirmDeleteManagedDriveFiles: job.confirmDeleteManagedDriveFiles,
    steps: job.steps.map((step) => {
      const mapped: DeletionJob["steps"][number] = {
        name: step.name,
        status: step.status,
        attempts: step.attempts,
      };
      if (step.lastErrorCode !== undefined) {
        mapped.lastErrorCode = step.lastErrorCode;
      }
      if (step.completedAt !== undefined) {
        mapped.completedAt = step.completedAt.toISOString();
      }
      return mapped;
    }),
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
  if (job.completedAt !== undefined) {
    dto.completedAt = job.completedAt.toISOString();
  }
  return dto;
}

export function toDeletionStatusDataDto(
  result: AccountDeletionStatusResult | NullableAccountDeletionStatusResult,
): DeletionStatusData {
  return {
    job: result.job === null ? null : toDeletionJobDto(result.job),
    backupRetentionDisclosure: result.backupRetentionDisclosure,
    localCleanupInstructions: [...result.localCleanupInstructions],
  };
}

export function toStartDeletionResponseDataDto(
  result: StartAccountDeletionResult,
): StartDeletionResponseData {
  return {
    job: toDeletionJobDto(result.job),
    deletionResumeToken: result.deletionResumeToken,
    backupRetentionDisclosure: result.backupRetentionDisclosure,
    localCleanupInstructions: [...result.localCleanupInstructions],
  };
}
