import { MAX_CURSOR_LENGTH, ValidationError } from "@lector/application";
import type {
  AnnotationRecord,
  PublicId,
  ReadingGoalRecord,
  ReadingSessionRecord,
  VocabularyEntryRecord,
} from "@lector/domain";
import type {
  AnnotationDoc,
  ReadingGoalDoc,
  ReadingSessionDoc,
  VocabularyEntryDoc,
} from "../models/index.js";

export interface DecodedTimestampCursor {
  readonly timestamp: Date;
  readonly publicId: PublicId;
}

/** Escapes all regular expression metacharacters so user queries cannot trigger ReDoS. */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function encodeTimestampCursor(timestamp: Date, publicId: PublicId): string {
  const payload = JSON.stringify({
    ts: timestamp.toISOString(),
    publicId,
  });
  return Buffer.from(payload, "utf8").toString("base64url");
}

export function decodeTimestampCursor(cursor: string): DecodedTimestampCursor {
  if (
    typeof cursor !== "string" ||
    cursor.trim().length === 0 ||
    cursor.length > MAX_CURSOR_LENGTH
  ) {
    throw new ValidationError("Invalid pagination cursor");
  }
  let parsed: unknown;
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    parsed = JSON.parse(raw);
  } catch {
    throw new ValidationError("Invalid pagination cursor");
  }

  if (typeof parsed !== "object" || parsed === null) {
    throw new ValidationError("Invalid pagination cursor");
  }

  const candidate = parsed as { ts?: unknown; publicId?: unknown };
  if (
    typeof candidate.ts !== "string" ||
    typeof candidate.publicId !== "string" ||
    candidate.publicId.length === 0
  ) {
    throw new ValidationError("Invalid pagination cursor");
  }

  const timestamp = new Date(candidate.ts);
  if (!Number.isFinite(timestamp.getTime())) {
    throw new ValidationError("Invalid pagination cursor");
  }

  return { timestamp, publicId: candidate.publicId };
}

export function toAnnotationRecord(
  doc: Omit<AnnotationDoc, "_id"> & { _id?: unknown },
): AnnotationRecord {
  const record: {
    publicId: PublicId;
    ownerId: PublicId;
    bookId: PublicId;
    type: AnnotationRecord["type"];
    selectedText?: string;
    note?: string;
    location: Readonly<Record<string, unknown>>;
    color: AnnotationRecord["color"];
    anchorState: AnnotationRecord["anchorState"];
    anchorConfidence?: number;
    createdAt: Date;
    updatedAt: Date;
    deletedAt?: Date | null;
    revision: number;
    schemaVersion: number;
  } = {
    publicId: doc.publicId,
    ownerId: doc.ownerId,
    bookId: doc.bookId,
    type: doc.type,
    location: { ...doc.location },
    color: doc.color,
    anchorState: doc.anchorState,
    createdAt: new Date(doc.createdAt.getTime()),
    updatedAt: new Date(doc.updatedAt.getTime()),
    revision: doc.revision,
    schemaVersion: doc.schemaVersion,
  };
  if (doc.selectedText !== undefined) {
    record.selectedText = doc.selectedText;
  }
  if (doc.note !== undefined) {
    record.note = doc.note;
  }
  if (doc.anchorConfidence !== undefined) {
    record.anchorConfidence = doc.anchorConfidence;
  }
  if (doc.deletedAt instanceof Date) {
    record.deletedAt = new Date(doc.deletedAt.getTime());
  } else if (doc.deletedAt === null) {
    record.deletedAt = null;
  }
  return record;
}

export function toVocabularyEntryRecord(
  doc: Omit<VocabularyEntryDoc, "_id"> & { _id?: unknown },
): VocabularyEntryRecord {
  const record: {
    publicId: PublicId;
    ownerId: PublicId;
    bookId?: PublicId;
    term: string;
    normalizedTerm: string;
    language?: string;
    context?: string;
    note?: string;
    aiDefinition?: string;
    sourceAnnotationId?: PublicId;
    reviewStatus: VocabularyEntryRecord["reviewStatus"];
    createdAt: Date;
    updatedAt: Date;
    deletedAt?: Date | null;
    revision: number;
    schemaVersion: number;
  } = {
    publicId: doc.publicId,
    ownerId: doc.ownerId,
    term: doc.term,
    normalizedTerm: doc.normalizedTerm,
    reviewStatus: doc.reviewStatus,
    createdAt: new Date(doc.createdAt.getTime()),
    updatedAt: new Date(doc.updatedAt.getTime()),
    revision: doc.revision,
    schemaVersion: doc.schemaVersion,
  };
  if (doc.bookId !== undefined) {
    record.bookId = doc.bookId;
  }
  if (doc.language !== undefined) {
    record.language = doc.language;
  }
  if (doc.context !== undefined) {
    record.context = doc.context;
  }
  if (doc.note !== undefined) {
    record.note = doc.note;
  }
  if (doc.aiDefinition !== undefined) {
    record.aiDefinition = doc.aiDefinition;
  }
  if (doc.sourceAnnotationId !== undefined) {
    record.sourceAnnotationId = doc.sourceAnnotationId;
  }
  if (doc.deletedAt instanceof Date) {
    record.deletedAt = new Date(doc.deletedAt.getTime());
  } else if (doc.deletedAt === null) {
    record.deletedAt = null;
  }
  return record;
}

export function toReadingSessionRecord(
  doc: Omit<ReadingSessionDoc, "_id"> & { _id?: unknown },
): ReadingSessionRecord {
  const record: {
    publicId: PublicId;
    ownerId: PublicId;
    bookId: PublicId;
    deviceId?: string;
    startedAt: Date;
    endedAt?: Date | null;
    durationMs: number;
    activeEventCount: number;
    idleCapSeconds?: number;
    estimationMethod: ReadingSessionRecord["estimationMethod"];
    startProgress?: number;
    endProgress?: number;
    pagesRead?: number;
    source: ReadingSessionRecord["source"];
    createdAt: Date;
    updatedAt: Date;
    schemaVersion: number;
  } = {
    publicId: doc.publicId,
    ownerId: doc.ownerId,
    bookId: doc.bookId,
    startedAt: new Date(doc.startedAt.getTime()),
    durationMs: doc.durationMs,
    activeEventCount: doc.activeEventCount,
    estimationMethod: doc.estimationMethod,
    source: doc.source,
    createdAt: new Date(doc.createdAt.getTime()),
    updatedAt: new Date(doc.updatedAt.getTime()),
    schemaVersion: doc.schemaVersion,
  };
  if (doc.deviceId !== undefined) {
    record.deviceId = doc.deviceId;
  }
  if (doc.endedAt instanceof Date) {
    record.endedAt = new Date(doc.endedAt.getTime());
  } else if (doc.endedAt === null) {
    record.endedAt = null;
  }
  if (doc.idleCapSeconds !== undefined) {
    record.idleCapSeconds = doc.idleCapSeconds;
  }
  if (doc.startProgress !== undefined) {
    record.startProgress = doc.startProgress;
  }
  if (doc.endProgress !== undefined) {
    record.endProgress = doc.endProgress;
  }
  if (doc.pagesRead !== undefined) {
    record.pagesRead = doc.pagesRead;
  }
  return record;
}

export function toReadingGoalRecord(
  doc: Omit<ReadingGoalDoc, "_id"> & { _id?: unknown },
): ReadingGoalRecord {
  const record: {
    ownerId: PublicId;
    dailyTargetMinutes?: number;
    weeklyTargetMinutes?: number;
    dailyTargetPages?: number;
    weeklyTargetPages?: number;
    timezone?: string;
    updatedAt: Date;
    revision: number;
    schemaVersion: number;
  } = {
    ownerId: doc.ownerId,
    updatedAt: new Date(doc.updatedAt.getTime()),
    revision: doc.revision,
    schemaVersion: doc.schemaVersion,
  };
  if (doc.dailyTargetMinutes !== undefined) {
    record.dailyTargetMinutes = doc.dailyTargetMinutes;
  }
  if (doc.weeklyTargetMinutes !== undefined) {
    record.weeklyTargetMinutes = doc.weeklyTargetMinutes;
  }
  if (doc.dailyTargetPages !== undefined) {
    record.dailyTargetPages = doc.dailyTargetPages;
  }
  if (doc.weeklyTargetPages !== undefined) {
    record.weeklyTargetPages = doc.weeklyTargetPages;
  }
  if (doc.timezone !== undefined) {
    record.timezone = doc.timezone;
  }
  return record;
}
