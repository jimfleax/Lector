import type {
  ActivityStatsSummary,
  AnnotationLocation,
  AnnotationRecord as AnnotationDto,
  ReadingGoal as ReadingGoalDto,
  ReadingSession as ReadingSessionDto,
  TombstoneDeleteData,
  VocabularyEntry as VocabularyEntryDto,
} from "@lector/contracts";
import { AnnotationLocationSchema } from "@lector/contracts";
import type {
  ActivityStatsSummary as DomainActivityStatsSummary,
  AnnotationRecord,
  ReadingGoalRecord,
  ReadingSessionRecord,
  VocabularyEntryRecord,
} from "@lector/domain";
import type { TombstoneDeleteResult } from "@lector/application";

/**
 * Maps a domain AnnotationRecord to the public Annotation DTO.
 * Never exposes ownerId or internal persistence identifiers.
 */
export function toAnnotationDto(record: AnnotationRecord): AnnotationDto {
  const parsedLocation = AnnotationLocationSchema.safeParse(record.location);
  const location = (
    parsedLocation.success ? parsedLocation.data : record.location
  ) as AnnotationLocation;

  const dto: AnnotationDto = {
    publicId: record.publicId,
    bookId: record.bookId,
    type: record.type,
    location,
    color: record.color,
    anchorState: record.anchorState,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    deletedAt: record.deletedAt instanceof Date ? record.deletedAt.toISOString() : null,
    revision: record.revision,
    schemaVersion: record.schemaVersion,
  };

  if (record.selectedText !== undefined) {
    dto.selectedText = record.selectedText;
  }
  if (record.note !== undefined) {
    dto.note = record.note;
  }
  if (record.anchorConfidence !== undefined) {
    dto.anchorConfidence = record.anchorConfidence;
  }

  return dto;
}

/**
 * Maps a TombstoneDeleteResult to the public TombstoneDeleteData DTO.
 */
export function toTombstoneDeleteDto(result: TombstoneDeleteResult): TombstoneDeleteData {
  return {
    deleted: result.deleted,
    publicId: result.publicId,
    deletedAt: result.deletedAt.toISOString(),
    revision: result.revision,
  };
}

/**
 * Maps a domain VocabularyEntryRecord to the public VocabularyEntry DTO.
 * Never exposes ownerId or internal persistence identifiers.
 */
export function toVocabularyEntryDto(record: VocabularyEntryRecord): VocabularyEntryDto {
  const dto: VocabularyEntryDto = {
    publicId: record.publicId,
    term: record.term,
    normalizedTerm: record.normalizedTerm,
    reviewStatus: record.reviewStatus,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    deletedAt: record.deletedAt instanceof Date ? record.deletedAt.toISOString() : null,
    revision: record.revision,
    schemaVersion: record.schemaVersion,
  };

  if (record.bookId !== undefined) {
    dto.bookId = record.bookId;
  }
  if (record.language !== undefined) {
    dto.language = record.language;
  }
  if (record.context !== undefined) {
    dto.context = record.context;
  }
  if (record.note !== undefined) {
    dto.note = record.note;
  }
  if (record.aiDefinition !== undefined) {
    dto.aiDefinition = record.aiDefinition;
  }
  if (record.sourceAnnotationId !== undefined) {
    dto.sourceAnnotationId = record.sourceAnnotationId;
  }

  return dto;
}

/**
 * Maps a domain ReadingSessionRecord to the public ReadingSession DTO.
 * Never exposes ownerId or internal persistence identifiers.
 */
export function toReadingSessionDto(record: ReadingSessionRecord): ReadingSessionDto {
  const dto: ReadingSessionDto = {
    publicId: record.publicId,
    bookId: record.bookId,
    startedAt: record.startedAt.toISOString(),
    endedAt: record.endedAt instanceof Date ? record.endedAt.toISOString() : null,
    durationMs: record.durationMs,
    activeEventCount: record.activeEventCount,
    estimationMethod: record.estimationMethod,
    source: record.source,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    schemaVersion: record.schemaVersion,
  };

  if (record.deviceId !== undefined) {
    dto.deviceId = record.deviceId;
  }
  if (record.idleCapSeconds !== undefined) {
    dto.idleCapSeconds = record.idleCapSeconds;
  }
  if (record.startProgress !== undefined) {
    dto.startProgress = record.startProgress;
  }
  if (record.endProgress !== undefined) {
    dto.endProgress = record.endProgress;
  }
  if (record.pagesRead !== undefined) {
    dto.pagesRead = record.pagesRead;
  }

  return dto;
}

/**
 * Maps a domain ActivityStatsSummary to the public ActivityStatsSummary DTO.
 */
export function toActivityStatsDto(summary: DomainActivityStatsSummary): ActivityStatsSummary {
  const goalProgress: ActivityStatsSummary["goalProgress"] = {};
  if (summary.goalProgress.dailyMinutes !== undefined) {
    goalProgress.dailyMinutes = { ...summary.goalProgress.dailyMinutes };
  }
  if (summary.goalProgress.weeklyMinutes !== undefined) {
    goalProgress.weeklyMinutes = { ...summary.goalProgress.weeklyMinutes };
  }
  if (summary.goalProgress.dailyPages !== undefined) {
    goalProgress.dailyPages = { ...summary.goalProgress.dailyPages };
  }
  if (summary.goalProgress.weeklyPages !== undefined) {
    goalProgress.weeklyPages = { ...summary.goalProgress.weeklyPages };
  }

  return {
    totalDurationMs: summary.totalDurationMs,
    totalSessions: summary.totalSessions,
    totalPagesRead: summary.totalPagesRead,
    totalProgressDelta: summary.totalProgressDelta,
    activeDays: summary.activeDays,
    currentStreakDays: summary.currentStreakDays,
    dailyBuckets: summary.dailyBuckets.map((bucket) => ({ ...bucket })),
    goalProgress,
  };
}

/**
 * Maps a domain ReadingGoalRecord to the public ReadingGoal DTO.
 * Strips ownerId and schemaVersion cleanly.
 */
export function toReadingGoalDto(record: ReadingGoalRecord): ReadingGoalDto {
  const dto: ReadingGoalDto = {
    updatedAt: record.updatedAt.toISOString(),
    revision: record.revision,
  };

  if (record.dailyTargetMinutes !== undefined) {
    dto.dailyTargetMinutes = record.dailyTargetMinutes;
  }
  if (record.weeklyTargetMinutes !== undefined) {
    dto.weeklyTargetMinutes = record.weeklyTargetMinutes;
  }
  if (record.dailyTargetPages !== undefined) {
    dto.dailyTargetPages = record.dailyTargetPages;
  }
  if (record.weeklyTargetPages !== undefined) {
    dto.weeklyTargetPages = record.weeklyTargetPages;
  }
  if (record.timezone !== undefined) {
    dto.timezone = record.timezone;
  }

  return dto;
}
