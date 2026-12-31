/**
 * @lector/application — Platform-agnostic offline sync use cases.
 *
 * Implements:
 * - pushSyncOperations (batch max 50, owner-scoped, idempotent via sync_receipts, field-aware conflict policy)
 * - pullSyncChanges (multi-entity ascending watermark pull, opaque base64url cursor; NO ack endpoint)
 * - getSyncStatus (open conflict count, latest server time, receipt summary)
 * - listSyncConflicts (owner-scoped paginated list)
 * - resolveSyncConflict (optimistic expectedServerRevision check, keep_server/keep_device/manual_merge)
 */

import {
  ANNOTATION_SCHEMA_VERSION,
  classifyNoteConflict,
  defaultColorForAnnotationType,
  isAnchorState,
  isAnnotationType,
  isSupportedFormat,
  isHighlightColor,
  isSyncConflictResolutionChoice,
  isSyncEntityType,
  isSyncOperationType,
  isValidReadingSpeedWpm,
  isVocabReviewStatus,
  MAX_READING_SPEED_SAMPLES,
  nextRevision,
  normalizeContentFingerprint,
  normalizeTerm,
  READING_ESTIMATION_METHOD,
  READING_GOAL_SCHEMA_VERSION,
  READING_SESSION_SCHEMA_VERSION,
  resolveProgressWinner,
  SYNC_ENTITY_TYPES,
  validateAnnotationNote,
  validateAnnotationSelectedText,
  validateBookTitle,
  validateVocabContext,
  validateVocabNote,
  validateVocabTerm,
  VOCABULARY_SCHEMA_VERSION,
  type AnchorState,
  type AnnotationRecord,
  type AnnotationType,
  type BookFormat,
  type BookRecord,
  type CollectionRecord,
  type HighlightColor,
  type ProgressCandidate,
  type PublicId,
  type ReadingGoalRecord,
  type ReadingProgressRecord,
  type ReadingSessionRecord,
  type ReadingStatus,
  type SyncConflictResolutionChoice,
  type SyncEntityType,
  type SyncOperationType,
  type VocabularyEntryRecord,
  type VocabReviewStatus,
} from "@lector/domain";
import type {
  ReadingGoalRepository,
  ReadingSessionRepository,
  ReadingSessionUpdatePatch,
} from "./activity-ports.js";
import type { AnnotationRepository, AnnotationUpdatePatch } from "./annotation-ports.js";
import { type Actor, authorize } from "./authz.js";
import { ConflictError, DuplicateBookError, NotFoundError, ValidationError } from "./errors.js";
import type {
  BookPreferencesRepository,
  BookPreferencesUpdatePatch,
  BookRepository,
  BookUpdatePatch,
  CollectionMembershipRepository,
  CollectionRepository,
  CollectionUpdatePatch,
  CursorPage,
  ReadingProgressRepository,
} from "./library-ports.js";
import type { Clock, IdGenerator, LoggerPort } from "./ports.js";
import type {
  SyncConflictEntityType,
  SyncConflictRecord,
  SyncConflictRepository,
  SyncConflictStatus,
  SyncEntityWatermark,
  SyncPullEntityChange,
  SyncPullRepository,
  SyncReceiptRecord,
  SyncReceiptRepository,
  SyncReceiptStatus,
} from "./sync-ports.js";
import type { VocabularyEntryRepository, VocabularyEntryUpdatePatch } from "./vocabulary-ports.js";

export const SYNC_PUSH_MAX_OPERATIONS = 50;
export const SYNC_PULL_DEFAULT_LIMIT = 50;
export const SYNC_PULL_MAX_LIMIT = 100;
export const SYNC_SERVER_SCHEMA_VERSION = 1;
export const SYNC_RECEIPT_RETENTION_DAYS = 90;
export const SYNC_CONFLICT_RESOLVED_RETENTION_DAYS = 180;
export const SYNC_RECEIPT_PENDING_REASON = "IN_PROGRESS";
export const STALE_PENDING_RECEIPT_MS = 5 * 60 * 1000;

const VALID_READING_STATUSES: ReadonlySet<string> = new Set<ReadingStatus>([
  "want_to_read",
  "reading",
  "finished",
  "archived",
]);

const PREF_FONT_SIZE_MIN = 8;
const PREF_FONT_SIZE_MAX = 72;
const PREF_LINE_HEIGHT_MIN = 1;
const PREF_LINE_HEIGHT_MAX = 3;
const PREF_MARGINS_MIN = 0;
const PREF_MARGINS_MAX = 200;
const PREF_PDF_ZOOM_MIN = 0.1;
const PREF_PDF_ZOOM_MAX = 10;

function isReadingStatus(value: unknown): value is ReadingStatus {
  return typeof value === "string" && VALID_READING_STATUSES.has(value);
}

function isFiniteInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

const DAY_MS = 86_400_000;
const MAX_CURSOR_LENGTH = 4096;
const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

function assertActiveActor(actor: Actor): PublicId {
  authorize(actor, "user:read_self", { ownerId: actor?.userId });
  return actor.userId;
}

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function parseIsoDate(value: unknown): Date | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms);
}

function isValidPageLimit(
  limit: number | undefined,
  defaultLimit: number,
  maxLimit: number,
): number {
  if (limit === undefined) return defaultLimit;
  if (!Number.isInteger(limit) || limit < 1 || limit > maxLimit) {
    throw new ValidationError(`Please choose between 1 and ${maxLimit} items.`);
  }
  return limit;
}

// ---------------------------------------------------------------------------
// Pure-TS UTF-8 Base64URL cursor codec (zero node:buffer dependency)
// ---------------------------------------------------------------------------

function base64UrlEncode(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_ALPHABET[(triple >> 18) & 0x3f];
    out += BASE64_ALPHABET[(triple >> 12) & 0x3f];
    if (i + 1 < bytes.length) out += BASE64_ALPHABET[(triple >> 6) & 0x3f];
    if (i + 2 < bytes.length) out += BASE64_ALPHABET[triple & 0x3f];
  }
  return out.replace(/\+/g, "-").replace(/\//g, "_");
}

function base64UrlDecode(encoded: string): string {
  if (!/^[A-Za-z0-9\-_]+$/.test(encoded)) {
    throw new ValidationError("Your sync position looks out of date. Please refresh and try syncing again.");
  }
  const paddedLength = encoded.length % 4;
  if (paddedLength === 1) {
    throw new ValidationError("Your sync position looks out of date. Please refresh and try syncing again.");
  }
  const b64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const bytes: number[] = [];
  for (let i = 0; i < b64.length; i += 4) {
    const c0 = BASE64_ALPHABET.indexOf(b64[i] ?? "");
    const c1 = BASE64_ALPHABET.indexOf(b64[i + 1] ?? "");
    const c2 = i + 2 < b64.length ? BASE64_ALPHABET.indexOf(b64[i + 2] ?? "") : -1;
    const c3 = i + 3 < b64.length ? BASE64_ALPHABET.indexOf(b64[i + 3] ?? "") : -1;
    if (c0 < 0 || c1 < 0 || (i + 2 < b64.length && c2 < 0) || (i + 3 < b64.length && c3 < 0)) {
      throw new ValidationError("Your sync position looks out of date. Please refresh and try syncing again.");
    }
    bytes.push((c0 << 2) | (c1 >> 4));
    if (c2 >= 0) bytes.push(((c1 & 0x0f) << 4) | (c2 >> 2));
    if (c3 >= 0) bytes.push(((c2 & 0x03) << 6) | c3);
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
}

export interface SyncCursorWatermarkMap {
  readonly v: 1;
  readonly watermarks: Partial<Record<SyncEntityType, SyncEntityWatermark>>;
}

export function encodeSyncCursor(cursor: SyncCursorWatermarkMap): string {
  return base64UrlEncode(JSON.stringify(cursor));
}

export function decodeSyncCursor(raw: string): SyncCursorWatermarkMap {
  if (typeof raw !== "string" || raw.trim().length === 0 || raw.length > MAX_CURSOR_LENGTH) {
    throw new ValidationError("Your sync position looks out of date. Please refresh and try syncing again.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(base64UrlDecode(raw));
  } catch (err) {
    if (err instanceof ValidationError) throw err;
    throw new ValidationError("Your sync position looks out of date. Please refresh and try syncing again.");
  }
  if (!isPlainObject(parsed) || parsed.v !== 1 || !isPlainObject(parsed.watermarks)) {
    throw new ValidationError("Your sync position looks out of date. Please refresh and try syncing again.");
  }
  const rawWatermarks = parsed.watermarks;
  const watermarks: Partial<Record<SyncEntityType, SyncEntityWatermark>> = {};
  for (const [key, value] of Object.entries(rawWatermarks)) {
    if (!isSyncEntityType(key)) {
      throw new ValidationError("Your sync position looks out of date. Please refresh and try syncing again.");
    }
    if (!isPlainObject(value)) {
      throw new ValidationError("Your sync position looks out of date. Please refresh and try syncing again.");
    }
    const ts = value.ts;
    const id = value.id;
    if (!parseIsoDate(ts) || !isNonEmptyString(id)) {
      throw new ValidationError("Your sync position looks out of date. Please refresh and try syncing again.");
    }
    watermarks[key] = { ts: ts as string, id };
  }
  return { v: 1, watermarks };
}

// ---------------------------------------------------------------------------
// Public deps & IO types
// ---------------------------------------------------------------------------

export interface SyncUseCaseDeps {
  readonly books: BookRepository;
  readonly bookPreferences: BookPreferencesRepository;
  readonly collections: CollectionRepository;
  readonly memberships: CollectionMembershipRepository;
  readonly progress: ReadingProgressRepository;
  readonly annotations: AnnotationRepository;
  readonly vocabulary: VocabularyEntryRepository;
  readonly goals: ReadingGoalRepository;
  readonly sessions: ReadingSessionRepository;
  readonly receipts: SyncReceiptRepository;
  readonly conflicts: SyncConflictRepository;
  readonly pull: SyncPullRepository;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  readonly logger: LoggerPort;
}

export interface SyncOperationInput {
  readonly operationId: PublicId;
  readonly deviceId: string;
  readonly sequence: number;
  readonly entityType: SyncEntityType;
  readonly entityPublicId: PublicId;
  readonly operationType: SyncOperationType;
  readonly baseRevision?: number | null | undefined;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly createdAt: string;
}

export interface PushSyncOperationsInput {
  readonly actor: Actor;
  readonly operations: readonly SyncOperationInput[];
}

export interface SyncPushResultItem {
  readonly operationId: PublicId;
  readonly status: SyncReceiptStatus;
  readonly serverRevision?: number | null | undefined;
  readonly conflictId?: PublicId | null | undefined;
  readonly reason?: string | null | undefined;
}

export interface PushSyncOperationsResult {
  readonly results: readonly SyncPushResultItem[];
  readonly serverTime: Date;
}

export interface PullSyncChangesInput {
  readonly actor: Actor;
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
}

export interface PullSyncChangesResult {
  readonly items: readonly SyncPullEntityChange[];
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
  readonly serverTime: Date;
}

export interface GetSyncStatusInput {
  readonly actor: Actor;
}

export interface SyncStatusResult {
  readonly serverTime: Date;
  readonly openConflictCount: number;
  readonly lastAppliedAt: Date | null;
  readonly serverSchemaVersion: number;
}

export interface ListSyncConflictsInput {
  readonly actor: Actor;
  readonly status?: SyncConflictStatus | undefined;
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
}

export interface ResolveSyncConflictInput {
  readonly actor: Actor;
  readonly conflictId: PublicId;
  readonly operationId?: PublicId | undefined;
  readonly choice: SyncConflictResolutionChoice;
  readonly expectedServerRevision: number;
  readonly mergedPayload?: Readonly<Record<string, unknown>> | undefined;
}

// ---------------------------------------------------------------------------
// Snapshot serialization helpers
// ---------------------------------------------------------------------------

function serializeAnnotation(record: AnnotationRecord): Readonly<Record<string, unknown>> {
  return {
    publicId: record.publicId,
    bookId: record.bookId,
    type: record.type,
    ...(record.selectedText !== undefined ? { selectedText: record.selectedText } : {}),
    ...(record.note !== undefined ? { note: record.note } : {}),
    location: record.location,
    color: record.color,
    anchorState: record.anchorState,
    ...(record.anchorConfidence !== undefined ? { anchorConfidence: record.anchorConfidence } : {}),
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    deletedAt: record.deletedAt ? record.deletedAt.toISOString() : null,
    revision: record.revision,
    schemaVersion: record.schemaVersion,
  };
}

function serializeVocabulary(record: VocabularyEntryRecord): Readonly<Record<string, unknown>> {
  return {
    publicId: record.publicId,
    ...(record.bookId !== undefined ? { bookId: record.bookId } : {}),
    term: record.term,
    normalizedTerm: record.normalizedTerm,
    ...(record.language !== undefined ? { language: record.language } : {}),
    ...(record.context !== undefined ? { context: record.context } : {}),
    ...(record.note !== undefined ? { note: record.note } : {}),
    ...(record.sourceAnnotationId !== undefined
      ? { sourceAnnotationId: record.sourceAnnotationId }
      : {}),
    reviewStatus: record.reviewStatus,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    deletedAt: record.deletedAt ? record.deletedAt.toISOString() : null,
    revision: record.revision,
    schemaVersion: record.schemaVersion,
  };
}

// ---------------------------------------------------------------------------
// Per-entity application helpers
// ---------------------------------------------------------------------------

interface ApplyOutcome {
  readonly status: "applied" | "conflict" | "rejected";
  readonly serverRevision?: number | undefined;
  readonly conflictId?: PublicId | undefined;
  readonly reason?: string | undefined;
}

function validateOperationEnvelope(op: SyncOperationInput): string | null {
  if (!isNonEmptyString(op.operationId)) return "INVALID_OPERATION_ID";
  if (!isNonEmptyString(op.deviceId)) return "INVALID_DEVICE_ID";
  if (!Number.isInteger(op.sequence) || op.sequence < 0) return "INVALID_SEQUENCE";
  if (!isSyncEntityType(op.entityType)) return "INVALID_ENTITY_TYPE";
  if (!isNonEmptyString(op.entityPublicId)) return "INVALID_ENTITY_PUBLIC_ID";
  if (!isSyncOperationType(op.operationType)) return "INVALID_OPERATION_TYPE";
  if (
    op.baseRevision !== undefined &&
    op.baseRevision !== null &&
    (!Number.isInteger(op.baseRevision) || op.baseRevision < 0)
  ) {
    return "INVALID_BASE_REVISION";
  }
  if (!isPlainObject(op.payload)) return "INVALID_PAYLOAD";
  if (!parseIsoDate(op.createdAt)) return "INVALID_CREATED_AT";
  return null;
}

function receiptToResult(receipt: SyncReceiptRecord): SyncPushResultItem {
  return {
    operationId: receipt.operationId,
    status: "duplicate",
    ...(receipt.resultRevision !== undefined ? { serverRevision: receipt.resultRevision } : {}),
    ...(receipt.conflictId !== undefined ? { conflictId: receipt.conflictId } : {}),
    ...(receipt.errorCode !== undefined ? { reason: receipt.errorCode } : {}),
  };
}

function isPendingReceipt(receipt: SyncReceiptRecord): boolean {
  return receipt.status === "duplicate" && receipt.errorCode === SYNC_RECEIPT_PENDING_REASON;
}

function buildAnnotationPatchFromPayload(
  payload: Readonly<Record<string, unknown>>,
  revision: number,
  now: Date,
): AnnotationUpdatePatch | string {
  let selectedText: string | undefined;
  if (typeof payload.selectedText === "string") {
    const res = validateAnnotationSelectedText(payload.selectedText);
    if (!res.ok) return "INVALID_SELECTED_TEXT";
    selectedText = res.value;
  }

  let note: string | undefined;
  if (typeof payload.note === "string") {
    const res = validateAnnotationNote(payload.note);
    if (!res.ok) return "INVALID_NOTE";
    note = res.value;
  }

  let location: Readonly<Record<string, unknown>> | undefined;
  if (payload.location !== undefined) {
    if (!isPlainObject(payload.location)) return "INVALID_LOCATION";
    location = payload.location;
  }

  let color: HighlightColor | undefined;
  if (typeof payload.color === "string") {
    if (!isHighlightColor(payload.color)) return "INVALID_COLOR";
    color = payload.color;
  }

  let anchorState: AnchorState | undefined;
  if (typeof payload.anchorState === "string") {
    if (!isAnchorState(payload.anchorState)) return "INVALID_ANCHOR_STATE";
    anchorState = payload.anchorState;
  }

  let anchorConfidence: number | undefined;
  if (typeof payload.anchorConfidence === "number") {
    if (
      !Number.isFinite(payload.anchorConfidence) ||
      payload.anchorConfidence < 0 ||
      payload.anchorConfidence > 1
    ) {
      return "INVALID_ANCHOR_CONFIDENCE";
    }
    anchorConfidence = payload.anchorConfidence;
  }

  return {
    ...(selectedText !== undefined ? { selectedText } : {}),
    ...(note !== undefined ? { note } : {}),
    ...(location !== undefined ? { location } : {}),
    ...(color !== undefined ? { color } : {}),
    ...(anchorState !== undefined ? { anchorState } : {}),
    ...(anchorConfidence !== undefined ? { anchorConfidence } : {}),
    revision,
    updatedAt: now,
  };
}

function buildVocabularyPatchFromPayload(
  payload: Readonly<Record<string, unknown>>,
  revision: number,
  now: Date,
): VocabularyEntryUpdatePatch | string {
  let term: string | undefined;
  let normalizedTerm: string | undefined;
  if (typeof payload.term === "string") {
    const res = validateVocabTerm(payload.term);
    if (!res.ok) return "INVALID_TERM";
    term = res.value;
    normalizedTerm = normalizeTerm(res.value);
  }

  let context: string | undefined;
  if (typeof payload.context === "string") {
    const res = validateVocabContext(payload.context);
    if (!res.ok) return "INVALID_CONTEXT";
    context = res.value;
  }

  let note: string | undefined;
  if (typeof payload.note === "string") {
    const res = validateVocabNote(payload.note);
    if (!res.ok) return "INVALID_NOTE";
    note = res.value;
  }

  let reviewStatus: VocabReviewStatus | undefined;
  if (typeof payload.reviewStatus === "string") {
    if (!isVocabReviewStatus(payload.reviewStatus)) return "INVALID_REVIEW_STATUS";
    reviewStatus = payload.reviewStatus;
  }

  const language = typeof payload.language === "string" ? payload.language : undefined;
  const bookId = isNonEmptyString(payload.bookId) ? payload.bookId : undefined;
  const sourceAnnotationId = isNonEmptyString(payload.sourceAnnotationId)
    ? payload.sourceAnnotationId
    : undefined;

  return {
    ...(bookId !== undefined ? { bookId } : {}),
    ...(term !== undefined ? { term } : {}),
    ...(normalizedTerm !== undefined ? { normalizedTerm } : {}),
    ...(language !== undefined ? { language } : {}),
    ...(context !== undefined ? { context } : {}),
    ...(note !== undefined ? { note } : {}),
    ...(sourceAnnotationId !== undefined ? { sourceAnnotationId } : {}),
    ...(reviewStatus !== undefined ? { reviewStatus } : {}),
    revision,
    updatedAt: now,
  };
}

async function persistConflict(
  deps: SyncUseCaseDeps,
  ownerId: PublicId,
  entityType: SyncConflictEntityType,
  op: SyncOperationInput,
  serverRevision: number,
  serverSnapshot: Readonly<Record<string, unknown>>,
  now: Date,
): Promise<ApplyOutcome> {
  const conflictId = deps.idGenerator.generate();
  const clientCreatedAt = parseIsoDate(op.createdAt) ?? now;
  const conflict: SyncConflictRecord = {
    conflictId,
    ownerId,
    entityType,
    entityPublicId: op.entityPublicId,
    operationId: op.operationId,
    deviceId: op.deviceId,
    baseRevision: op.baseRevision ?? null,
    serverRevision,
    serverSnapshot,
    clientPayload: op.payload,
    clientCreatedAt,
    status: "open",
    createdAt: now,
    updatedAt: now,
  };
  await deps.conflicts.create(conflict);
  return { status: "conflict", conflictId, serverRevision };
}

async function applyAnnotationOp(
  deps: SyncUseCaseDeps,
  ownerId: PublicId,
  op: SyncOperationInput,
  now: Date,
): Promise<ApplyOutcome> {
  const existing = await deps.annotations.findByPublicId(ownerId, op.entityPublicId, {
    includeDeleted: true,
  });

  if (op.operationType === "create") {
    if (existing !== null) {
      return persistConflict(
        deps,
        ownerId,
        "annotation",
        op,
        existing.revision,
        serializeAnnotation(existing),
        now,
      );
    }

    const bookId = op.payload.bookId;
    if (!isNonEmptyString(bookId)) return { status: "rejected", reason: "MISSING_BOOK_ID" };
    const book = await deps.books.findByPublicId(ownerId, bookId);
    if (book === null) return { status: "rejected", reason: "BOOK_NOT_FOUND" };

    const rawType = op.payload.type;
    if (typeof rawType !== "string" || !isAnnotationType(rawType)) {
      return { status: "rejected", reason: "INVALID_ANNOTATION_TYPE" };
    }
    const type: AnnotationType = rawType;

    const location = op.payload.location;
    if (!isPlainObject(location)) return { status: "rejected", reason: "INVALID_LOCATION" };

    let selectedText: string | undefined;
    if (typeof op.payload.selectedText === "string") {
      const res = validateAnnotationSelectedText(op.payload.selectedText);
      if (!res.ok) return { status: "rejected", reason: "INVALID_SELECTED_TEXT" };
      selectedText = res.value;
    }

    let note: string | undefined;
    if (typeof op.payload.note === "string") {
      const res = validateAnnotationNote(op.payload.note);
      if (!res.ok) return { status: "rejected", reason: "INVALID_NOTE" };
      note = res.value;
    }

    let color: HighlightColor = defaultColorForAnnotationType(type);
    if (typeof op.payload.color === "string") {
      if (!isHighlightColor(op.payload.color)) {
        return { status: "rejected", reason: "INVALID_COLOR" };
      }
      color = op.payload.color;
    }

    let anchorState: AnchorState = "resolved";
    if (typeof op.payload.anchorState === "string") {
      if (!isAnchorState(op.payload.anchorState)) {
        return { status: "rejected", reason: "INVALID_ANCHOR_STATE" };
      }
      anchorState = op.payload.anchorState;
    }

    const anchorConfidence =
      typeof op.payload.anchorConfidence === "number" &&
      Number.isFinite(op.payload.anchorConfidence) &&
      op.payload.anchorConfidence >= 0 &&
      op.payload.anchorConfidence <= 1
        ? op.payload.anchorConfidence
        : undefined;

    const created = await deps.annotations.create({
      publicId: op.entityPublicId,
      ownerId,
      bookId,
      type,
      ...(selectedText !== undefined ? { selectedText } : {}),
      ...(note !== undefined ? { note } : {}),
      location,
      color,
      anchorState,
      ...(anchorConfidence !== undefined ? { anchorConfidence } : {}),
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
      schemaVersion: ANNOTATION_SCHEMA_VERSION,
    });
    return { status: "applied", serverRevision: created.revision };
  }

  if (existing === null) {
    if (op.operationType === "delete") {
      return { status: "applied", serverRevision: 0 };
    }
    return { status: "rejected", reason: "NOT_FOUND" };
  }

  const classification = classifyNoteConflict({
    existingRevision: existing.revision,
    existingDeletedAt: existing.deletedAt,
    operationType: op.operationType,
    baseRevision: op.baseRevision,
  });

  if (classification.kind === "already_deleted") {
    return { status: "applied", serverRevision: existing.revision };
  }
  if (classification.conflict) {
    return persistConflict(
      deps,
      ownerId,
      "annotation",
      op,
      existing.revision,
      serializeAnnotation(existing),
      now,
    );
  }

  const rev = nextRevision(existing.revision);
  if (op.operationType === "delete") {
    const deleted = await deps.annotations.update(ownerId, op.entityPublicId, {
      deletedAt: now,
      revision: rev,
      updatedAt: now,
    });
    return { status: "applied", serverRevision: deleted?.revision ?? rev };
  }

  const patchOrErr = buildAnnotationPatchFromPayload(op.payload, rev, now);
  if (typeof patchOrErr === "string") {
    return { status: "rejected", reason: patchOrErr };
  }
  const updated = await deps.annotations.update(ownerId, op.entityPublicId, patchOrErr);
  return { status: "applied", serverRevision: updated?.revision ?? rev };
}

async function applyVocabularyOp(
  deps: SyncUseCaseDeps,
  ownerId: PublicId,
  op: SyncOperationInput,
  now: Date,
): Promise<ApplyOutcome> {
  const existing = await deps.vocabulary.findByPublicId(ownerId, op.entityPublicId, {
    includeDeleted: true,
  });

  if (op.operationType === "create") {
    if (existing !== null) {
      return persistConflict(
        deps,
        ownerId,
        "vocabulary_entry",
        op,
        existing.revision,
        serializeVocabulary(existing),
        now,
      );
    }

    const rawTerm = op.payload.term;
    if (typeof rawTerm !== "string") return { status: "rejected", reason: "MISSING_TERM" };
    const termRes = validateVocabTerm(rawTerm);
    if (!termRes.ok) return { status: "rejected", reason: "INVALID_TERM" };

    let bookId: PublicId | undefined;
    if (isNonEmptyString(op.payload.bookId)) {
      const book = await deps.books.findByPublicId(ownerId, op.payload.bookId);
      if (book === null) return { status: "rejected", reason: "BOOK_NOT_FOUND" };
      bookId = op.payload.bookId;
    }

    let context: string | undefined;
    if (typeof op.payload.context === "string") {
      const res = validateVocabContext(op.payload.context);
      if (!res.ok) return { status: "rejected", reason: "INVALID_CONTEXT" };
      context = res.value;
    }

    let note: string | undefined;
    if (typeof op.payload.note === "string") {
      const res = validateVocabNote(op.payload.note);
      if (!res.ok) return { status: "rejected", reason: "INVALID_NOTE" };
      note = res.value;
    }

    let reviewStatus: VocabReviewStatus = "new";
    if (typeof op.payload.reviewStatus === "string") {
      if (!isVocabReviewStatus(op.payload.reviewStatus)) {
        return { status: "rejected", reason: "INVALID_REVIEW_STATUS" };
      }
      reviewStatus = op.payload.reviewStatus;
    }

    const language = typeof op.payload.language === "string" ? op.payload.language : undefined;
    const sourceAnnotationId = isNonEmptyString(op.payload.sourceAnnotationId)
      ? op.payload.sourceAnnotationId
      : undefined;

    const created = await deps.vocabulary.create({
      publicId: op.entityPublicId,
      ownerId,
      ...(bookId !== undefined ? { bookId } : {}),
      term: termRes.value,
      normalizedTerm: normalizeTerm(termRes.value),
      ...(language !== undefined ? { language } : {}),
      ...(context !== undefined ? { context } : {}),
      ...(note !== undefined ? { note } : {}),
      ...(sourceAnnotationId !== undefined ? { sourceAnnotationId } : {}),
      reviewStatus,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
      schemaVersion: VOCABULARY_SCHEMA_VERSION,
    });
    return { status: "applied", serverRevision: created.revision };
  }

  if (existing === null) {
    if (op.operationType === "delete") {
      return { status: "applied", serverRevision: 0 };
    }
    return { status: "rejected", reason: "NOT_FOUND" };
  }

  const classification = classifyNoteConflict({
    existingRevision: existing.revision,
    existingDeletedAt: existing.deletedAt,
    operationType: op.operationType,
    baseRevision: op.baseRevision,
  });

  if (classification.kind === "already_deleted") {
    return { status: "applied", serverRevision: existing.revision };
  }
  if (classification.conflict) {
    return persistConflict(
      deps,
      ownerId,
      "vocabulary_entry",
      op,
      existing.revision,
      serializeVocabulary(existing),
      now,
    );
  }

  const rev = nextRevision(existing.revision);
  if (op.operationType === "delete") {
    const deleted = await deps.vocabulary.update(ownerId, op.entityPublicId, {
      deletedAt: now,
      revision: rev,
      updatedAt: now,
    });
    return { status: "applied", serverRevision: deleted?.revision ?? rev };
  }

  const patchOrErr = buildVocabularyPatchFromPayload(op.payload, rev, now);
  if (typeof patchOrErr === "string") {
    return { status: "rejected", reason: patchOrErr };
  }
  const updated = await deps.vocabulary.update(ownerId, op.entityPublicId, patchOrErr);
  return { status: "applied", serverRevision: updated?.revision ?? rev };
}

async function applyReadingProgressOp(
  deps: SyncUseCaseDeps,
  ownerId: PublicId,
  op: SyncOperationInput,
  now: Date,
): Promise<ApplyOutcome> {
  const bookId = op.entityPublicId;
  if (op.operationType === "delete") {
    await deps.progress.deleteByBook(ownerId, bookId);
    return { status: "applied", serverRevision: 0 };
  }

  const book = await deps.books.findByPublicId(ownerId, bookId);
  if (book === null) return { status: "rejected", reason: "BOOK_NOT_FOUND" };

  const progressVal = op.payload.progress;
  if (
    typeof progressVal !== "number" ||
    !Number.isFinite(progressVal) ||
    progressVal < 0 ||
    progressVal > 1
  ) {
    return { status: "rejected", reason: "INVALID_PROGRESS" };
  }

  const rawFormat = op.payload.format;
  const format: BookFormat =
    typeof rawFormat === "string" && isSupportedFormat(rawFormat) ? rawFormat : book.format;

  const existing = await deps.progress.findByBook(ownerId, bookId);
  const existingCandidate: ProgressCandidate | null = existing
    ? {
        bookId: existing.bookId,
        ...(existing.sourceDeviceId !== undefined
          ? { sourceDeviceId: existing.sourceDeviceId }
          : {}),
        sequence: existing.revision,
        clientUpdatedAt: existing.lastReadAt,
        receivedAt: existing.updatedAt,
      }
    : null;

  const clientCreatedAt = parseIsoDate(op.createdAt) ?? now;
  const incomingCandidate: ProgressCandidate = {
    bookId,
    sourceDeviceId: op.deviceId,
    sequence: op.sequence,
    clientUpdatedAt: clientCreatedAt,
    receivedAt: now,
  };

  const winner = resolveProgressWinner(existingCandidate, incomingCandidate, now);
  if (winner === "existing" && existing !== null) {
    return { status: "applied", serverRevision: existing.revision };
  }

  const nextRev = existing
    ? existing.sourceDeviceId === op.deviceId
      ? Math.max(nextRevision(existing.revision), op.sequence)
      : nextRevision(existing.revision)
    : Math.max(1, op.sequence);
  const location = isPlainObject(op.payload.location) ? op.payload.location : undefined;
  const record: ReadingProgressRecord = {
    ownerId,
    bookId,
    format,
    progress: progressVal,
    ...(location !== undefined ? { location } : {}),
    lastReadAt: now,
    sourceDeviceId: op.deviceId,
    revision: nextRev,
    updatedAt: now,
    schemaVersion: 1,
  };
  const saved = await deps.progress.upsert(record);
  return { status: "applied", serverRevision: saved.revision };
}

async function applyReadingGoalOp(
  deps: SyncUseCaseDeps,
  ownerId: PublicId,
  op: SyncOperationInput,
  now: Date,
): Promise<ApplyOutcome> {
  const existing = await deps.goals.findByOwner(ownerId);
  const nextRev = existing ? nextRevision(existing.revision) : 1;

  const numOrUndef = (key: string): number | undefined => {
    const v = op.payload[key];
    return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;
  };
  const dailyTargetMinutes = numOrUndef("dailyTargetMinutes");
  const weeklyTargetMinutes = numOrUndef("weeklyTargetMinutes");
  const dailyTargetPages = numOrUndef("dailyTargetPages");
  const weeklyTargetPages = numOrUndef("weeklyTargetPages");
  const timezone = typeof op.payload.timezone === "string" ? op.payload.timezone : undefined;

  const goal: ReadingGoalRecord = {
    ownerId,
    ...(dailyTargetMinutes !== undefined ? { dailyTargetMinutes } : {}),
    ...(weeklyTargetMinutes !== undefined ? { weeklyTargetMinutes } : {}),
    ...(dailyTargetPages !== undefined ? { dailyTargetPages } : {}),
    ...(weeklyTargetPages !== undefined ? { weeklyTargetPages } : {}),
    ...(timezone !== undefined ? { timezone } : {}),
    updatedAt: now,
    revision: nextRev,
    schemaVersion: READING_GOAL_SCHEMA_VERSION,
  };
  const saved = await deps.goals.upsert(goal);
  return { status: "applied", serverRevision: saved.revision };
}

async function applyReadingSessionOp(
  deps: SyncUseCaseDeps,
  ownerId: PublicId,
  op: SyncOperationInput,
  now: Date,
): Promise<ApplyOutcome> {
  if (op.operationType === "delete") {
    return { status: "rejected", reason: "DELETE_NOT_SUPPORTED" };
  }

  const durationMs =
    typeof op.payload.durationMs === "number" && Number.isFinite(op.payload.durationMs)
      ? op.payload.durationMs
      : NaN;
  const activeEventCount =
    typeof op.payload.activeEventCount === "number" && Number.isFinite(op.payload.activeEventCount)
      ? op.payload.activeEventCount
      : NaN;
  if (
    !Number.isFinite(durationMs) ||
    durationMs < 0 ||
    !Number.isFinite(activeEventCount) ||
    activeEventCount < 0
  ) {
    return { status: "rejected", reason: "INVALID_SESSION_METRICS" };
  }

  const endedAt = op.payload.endedAt !== undefined ? parseIsoDate(op.payload.endedAt) : undefined;
  const idleCapSeconds =
    typeof op.payload.idleCapSeconds === "number" && Number.isFinite(op.payload.idleCapSeconds)
      ? op.payload.idleCapSeconds
      : undefined;
  const startProgress =
    typeof op.payload.startProgress === "number" && Number.isFinite(op.payload.startProgress)
      ? op.payload.startProgress
      : undefined;
  const endProgress =
    typeof op.payload.endProgress === "number" && Number.isFinite(op.payload.endProgress)
      ? op.payload.endProgress
      : undefined;
  const pagesRead =
    typeof op.payload.pagesRead === "number" && Number.isFinite(op.payload.pagesRead)
      ? op.payload.pagesRead
      : undefined;

  const existing = await deps.sessions.findByPublicId(ownerId, op.entityPublicId);
  if (existing !== null) {
    const patch: ReadingSessionUpdatePatch = {
      ...(endedAt !== undefined ? { endedAt } : {}),
      durationMs,
      activeEventCount,
      ...(idleCapSeconds !== undefined ? { idleCapSeconds } : {}),
      ...(startProgress !== undefined ? { startProgress } : {}),
      ...(endProgress !== undefined ? { endProgress } : {}),
      ...(pagesRead !== undefined ? { pagesRead } : {}),
      updatedAt: now,
    };
    await deps.sessions.update(ownerId, op.entityPublicId, patch);
    return { status: "applied", serverRevision: 1 };
  }

  const bookId = op.payload.bookId;
  if (!isNonEmptyString(bookId)) return { status: "rejected", reason: "MISSING_BOOK_ID" };
  const book = await deps.books.findByPublicId(ownerId, bookId);
  if (book === null) return { status: "rejected", reason: "BOOK_NOT_FOUND" };
  const startedAt = parseIsoDate(op.payload.startedAt) ?? now;
  const source = op.payload.source === "desktop" ? "desktop" : "web";

  const created: ReadingSessionRecord = {
    publicId: op.entityPublicId,
    ownerId,
    bookId,
    deviceId: op.deviceId,
    startedAt,
    ...(endedAt !== undefined ? { endedAt } : {}),
    durationMs,
    activeEventCount,
    ...(idleCapSeconds !== undefined ? { idleCapSeconds } : {}),
    estimationMethod: READING_ESTIMATION_METHOD,
    ...(startProgress !== undefined ? { startProgress } : {}),
    ...(endProgress !== undefined ? { endProgress } : {}),
    ...(pagesRead !== undefined ? { pagesRead } : {}),
    source,
    createdAt: now,
    updatedAt: now,
    schemaVersion: READING_SESSION_SCHEMA_VERSION,
  };
  await deps.sessions.create(created);
  return { status: "applied", serverRevision: 1 };
}

async function applyBookOp(
  deps: SyncUseCaseDeps,
  ownerId: PublicId,
  op: SyncOperationInput,
  now: Date,
): Promise<ApplyOutcome> {
  if (op.operationType === "delete") {
    await deps.books.delete(ownerId, op.entityPublicId);
    return { status: "applied", serverRevision: 1 };
  }

  const existing = await deps.books.findByPublicId(ownerId, op.entityPublicId);
  if (existing === null) {
    if (op.operationType !== "create") return { status: "rejected", reason: "NOT_FOUND" };
    const rawTitle = op.payload.title;
    if (typeof rawTitle !== "string") return { status: "rejected", reason: "MISSING_TITLE" };
    const titleRes = validateBookTitle(rawTitle);
    if (!titleRes.ok) return { status: "rejected", reason: "INVALID_TITLE" };

    const rawFormat = op.payload.format;
    if (typeof rawFormat !== "string" || !isSupportedFormat(rawFormat)) {
      return { status: "rejected", reason: "INVALID_FORMAT" };
    }
    const authors = Array.isArray(op.payload.authors)
      ? op.payload.authors.filter((a): a is string => typeof a === "string")
      : [];
    let status: ReadingStatus = "want_to_read";
    if (op.payload.status !== undefined) {
      if (!isReadingStatus(op.payload.status)) {
        return { status: "rejected", reason: "INVALID_STATUS" };
      }
      status = op.payload.status;
    }

    let contentFingerprint: string | undefined;
    if (op.payload.contentFingerprint !== undefined) {
      const normalized = normalizeContentFingerprint(
        typeof op.payload.contentFingerprint === "string"
          ? op.payload.contentFingerprint
          : undefined,
      );
      if (normalized === null) {
        return { status: "rejected", reason: "INVALID_CONTENT_FINGERPRINT" };
      }
      contentFingerprint = normalized;
      if (deps.books.findByContentFingerprint) {
        const duplicate = await deps.books.findByContentFingerprint(ownerId, contentFingerprint);
        if (duplicate !== null) {
          return { status: "rejected", reason: "DUPLICATE_CONTENT" };
        }
      }
    }

    const created: BookRecord = {
      publicId: op.entityPublicId,
      ownerId,
      title: titleRes.value,
      authors,
      format: rawFormat,
      ...(contentFingerprint !== undefined ? { contentFingerprint } : {}),
      sources: [{ kind: "web_upload", deviceId: op.deviceId, importedAt: now }],
      status,
      createdAt: now,
      updatedAt: now,
      revision: 1,
      schemaVersion: 1,
    };
    try {
      await deps.books.create(created);
    } catch (error) {
      if (error instanceof DuplicateBookError) {
        return { status: "rejected", reason: "DUPLICATE_CONTENT" };
      }
      throw error;
    }
    return { status: "applied", serverRevision: 1 };
  }

  let title: string | undefined;
  if (typeof op.payload.title === "string") {
    const res = validateBookTitle(op.payload.title);
    if (!res.ok) return { status: "rejected", reason: "INVALID_TITLE" };
    title = res.value;
  }
  const authors = Array.isArray(op.payload.authors)
    ? op.payload.authors.filter((a): a is string => typeof a === "string")
    : undefined;
  const description =
    typeof op.payload.description === "string" ? op.payload.description : undefined;
  const language = typeof op.payload.language === "string" ? op.payload.language : undefined;
  let status: ReadingStatus | undefined;
  if (op.payload.status !== undefined) {
    if (!isReadingStatus(op.payload.status)) {
      return { status: "rejected", reason: "INVALID_STATUS" };
    }
    status = op.payload.status;
  }

  const patch: BookUpdatePatch = {
    ...(title !== undefined ? { title } : {}),
    ...(authors !== undefined ? { authors } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(language !== undefined ? { language } : {}),
    ...(status !== undefined ? { status } : {}),
    updatedAt: now,
  };
  await deps.books.update(ownerId, op.entityPublicId, patch);
  return { status: "applied", serverRevision: nextRevision(existing.revision ?? 1) };
}

async function applyBookPreferencesOp(
  deps: SyncUseCaseDeps,
  ownerId: PublicId,
  op: SyncOperationInput,
  now: Date,
): Promise<ApplyOutcome> {
  if (op.operationType === "delete") {
    await deps.bookPreferences.deleteByBook(ownerId, op.entityPublicId);
    return { status: "applied", serverRevision: 0 };
  }
  const book = await deps.books.findByPublicId(ownerId, op.entityPublicId);
  if (book === null) {
    return { status: "rejected", reason: "BOOK_NOT_FOUND" };
  }
  const rawFormat = op.payload.format;
  if (typeof rawFormat !== "string" || !isSupportedFormat(rawFormat)) {
    return { status: "rejected", reason: "INVALID_FORMAT" };
  }

  let fontSize: number | undefined;
  if (op.payload.fontSize !== undefined) {
    if (!isFiniteInRange(op.payload.fontSize, PREF_FONT_SIZE_MIN, PREF_FONT_SIZE_MAX)) {
      return { status: "rejected", reason: "INVALID_FONT_SIZE" };
    }
    fontSize = op.payload.fontSize;
  }

  let lineHeight: number | undefined;
  if (op.payload.lineHeight !== undefined) {
    if (!isFiniteInRange(op.payload.lineHeight, PREF_LINE_HEIGHT_MIN, PREF_LINE_HEIGHT_MAX)) {
      return { status: "rejected", reason: "INVALID_LINE_HEIGHT" };
    }
    lineHeight = op.payload.lineHeight;
  }

  let margins: number | undefined;
  if (op.payload.margins !== undefined) {
    if (!isFiniteInRange(op.payload.margins, PREF_MARGINS_MIN, PREF_MARGINS_MAX)) {
      return { status: "rejected", reason: "INVALID_MARGINS" };
    }
    margins = op.payload.margins;
  }

  let pdfZoom: number | undefined;
  if (op.payload.pdfZoom !== undefined) {
    if (!isFiniteInRange(op.payload.pdfZoom, PREF_PDF_ZOOM_MIN, PREF_PDF_ZOOM_MAX)) {
      return { status: "rejected", reason: "INVALID_PDF_ZOOM" };
    }
    pdfZoom = op.payload.pdfZoom;
  }
  let readingSpeedPatch: BookPreferencesUpdatePatch["readingSpeed"];
  if (op.payload.readingSpeed === null) {
    readingSpeedPatch = null;
  } else if (op.payload.readingSpeed && typeof op.payload.readingSpeed === "object") {
    const rs = op.payload.readingSpeed as Record<string, unknown>;
    const emaOk = rs.emaWpm === null || isValidReadingSpeedWpm(rs.emaWpm);
    const globalOk = rs.globalBaselineWpm === null || isValidReadingSpeedWpm(rs.globalBaselineWpm);
    const recentOk =
      Array.isArray(rs.recentWpms) &&
      rs.recentWpms.length <= MAX_READING_SPEED_SAMPLES &&
      rs.recentWpms.every(isValidReadingSpeedWpm);
    const countOk =
      typeof rs.sampleCount === "number" && Number.isInteger(rs.sampleCount) && rs.sampleCount >= 0;
    const parsedUpdatedAt = typeof rs.updatedAt === "string" ? new Date(rs.updatedAt) : null;
    if (
      emaOk &&
      globalOk &&
      recentOk &&
      countOk &&
      parsedUpdatedAt !== null &&
      Number.isFinite(parsedUpdatedAt.getTime())
    ) {
      readingSpeedPatch = {
        emaWpm: rs.emaWpm as number | null,
        recentWpms: [...(rs.recentWpms as number[])],
        sampleCount: rs.sampleCount as number,
        globalBaselineWpm: rs.globalBaselineWpm as number | null,
        updatedAt: parsedUpdatedAt,
      };
    }
  }
  const patch: BookPreferencesUpdatePatch = {
    format: rawFormat,
    ...(op.payload.epubLayout === "paginated" || op.payload.epubLayout === "scroll"
      ? { epubLayout: op.payload.epubLayout }
      : {}),
    ...(typeof op.payload.fontFamily === "string" ? { fontFamily: op.payload.fontFamily } : {}),
    ...(fontSize !== undefined ? { fontSize } : {}),
    ...(lineHeight !== undefined ? { lineHeight } : {}),
    ...(margins !== undefined ? { margins } : {}),
    ...(op.payload.theme === "light" || op.payload.theme === "dark" || op.payload.theme === "system"
      ? { theme: op.payload.theme }
      : {}),
    ...(pdfZoom !== undefined ? { pdfZoom } : {}),
    ...(op.payload.pdfPageFit === "width" ||
    op.payload.pdfPageFit === "page" ||
    op.payload.pdfPageFit === "custom"
      ? { pdfPageFit: op.payload.pdfPageFit }
      : {}),
    ...(readingSpeedPatch !== undefined ? { readingSpeed: readingSpeedPatch } : {}),
    updatedAt: now,
  };
  await deps.bookPreferences.upsert(ownerId, op.entityPublicId, patch);
  return { status: "applied", serverRevision: 1 };
}

async function applyCollectionOp(
  deps: SyncUseCaseDeps,
  ownerId: PublicId,
  op: SyncOperationInput,
  now: Date,
): Promise<ApplyOutcome> {
  if (op.operationType === "delete") {
    await deps.collections.delete(ownerId, op.entityPublicId);
    return { status: "applied", serverRevision: 1 };
  }
  const existing = await deps.collections.findByPublicId(ownerId, op.entityPublicId);
  if (existing === null) {
    if (op.operationType !== "create") return { status: "rejected", reason: "NOT_FOUND" };
    if (!isNonEmptyString(op.payload.name)) {
      return { status: "rejected", reason: "MISSING_NAME" };
    }
    const created: CollectionRecord = {
      publicId: op.entityPublicId,
      ownerId,
      name: op.payload.name.trim(),
      ...(typeof op.payload.description === "string"
        ? { description: op.payload.description }
        : {}),
      createdAt: now,
      updatedAt: now,
      revision: 1,
      schemaVersion: 1,
    };
    await deps.collections.create(created);
    return { status: "applied", serverRevision: 1 };
  }

  const patch: CollectionUpdatePatch = {
    ...(isNonEmptyString(op.payload.name) ? { name: op.payload.name.trim() } : {}),
    ...(typeof op.payload.description === "string" ? { description: op.payload.description } : {}),
    updatedAt: now,
  };
  await deps.collections.update(ownerId, op.entityPublicId, patch);
  return { status: "applied", serverRevision: nextRevision(existing.revision ?? 1) };
}

async function applyCollectionMembershipOp(
  deps: SyncUseCaseDeps,
  ownerId: PublicId,
  op: SyncOperationInput,
  now: Date,
): Promise<ApplyOutcome> {
  let collectionId = isNonEmptyString(op.payload.collectionId)
    ? op.payload.collectionId
    : undefined;
  let bookId = isNonEmptyString(op.payload.bookId) ? op.payload.bookId : undefined;

  if (
    (collectionId !== undefined && collectionId.includes(":")) ||
    (bookId !== undefined && bookId.includes(":"))
  ) {
    return { status: "rejected", reason: "INVALID_MEMBERSHIP_IDS" };
  }

  if (!collectionId || !bookId) {
    const parts = op.entityPublicId.split(":");
    if (parts.length !== 2) {
      return { status: "rejected", reason: "INVALID_MEMBERSHIP_IDS" };
    }
    const [cid, bid] = parts;
    if (!isNonEmptyString(cid) || !isNonEmptyString(bid)) {
      return { status: "rejected", reason: "INVALID_MEMBERSHIP_IDS" };
    }
    if (!collectionId) collectionId = cid;
    if (!bookId) bookId = bid;
  }

  if (op.operationType === "delete") {
    await deps.memberships.remove(ownerId, collectionId, bookId);
    return { status: "applied", serverRevision: 0 };
  }

  const [collection, book] = await Promise.all([
    deps.collections.findByPublicId(ownerId, collectionId),
    deps.books.findByPublicId(ownerId, bookId),
  ]);
  if (collection === null) {
    return { status: "rejected", reason: "COLLECTION_NOT_FOUND" };
  }
  if (book === null) {
    return { status: "rejected", reason: "BOOK_NOT_FOUND" };
  }

  if (
    op.payload.order !== undefined &&
    (typeof op.payload.order !== "number" || !Number.isFinite(op.payload.order))
  ) {
    return { status: "rejected", reason: "INVALID_ORDER" };
  }
  const order = typeof op.payload.order === "number" ? op.payload.order : undefined;
  await deps.memberships.add({
    ownerId,
    collectionId,
    bookId,
    ...(order !== undefined ? { order } : {}),
    addedAt: now,
  });
  return { status: "applied", serverRevision: 1 };
}

async function applySyncOperation(
  deps: SyncUseCaseDeps,
  ownerId: PublicId,
  op: SyncOperationInput,
  now: Date,
): Promise<ApplyOutcome> {
  switch (op.entityType) {
    case "annotation":
      return applyAnnotationOp(deps, ownerId, op, now);
    case "vocabulary_entry":
      return applyVocabularyOp(deps, ownerId, op, now);
    case "reading_progress":
      return applyReadingProgressOp(deps, ownerId, op, now);
    case "reading_goal":
      return applyReadingGoalOp(deps, ownerId, op, now);
    case "reading_session":
      return applyReadingSessionOp(deps, ownerId, op, now);
    case "book":
      return applyBookOp(deps, ownerId, op, now);
    case "book_preferences":
      return applyBookPreferencesOp(deps, ownerId, op, now);
    case "collection":
      return applyCollectionOp(deps, ownerId, op, now);
    case "collection_membership":
      return applyCollectionMembershipOp(deps, ownerId, op, now);
  }
}

// ---------------------------------------------------------------------------
// Public use cases
// ---------------------------------------------------------------------------

export async function pushSyncOperations(
  deps: SyncUseCaseDeps,
  input: PushSyncOperationsInput,
): Promise<PushSyncOperationsResult> {
  const ownerId = assertActiveActor(input.actor);

  if (
    !Array.isArray(input.operations) ||
    input.operations.length < 1 ||
    input.operations.length > SYNC_PUSH_MAX_OPERATIONS
  ) {
    throw new ValidationError(
      `Please sync between 1 and ${SYNC_PUSH_MAX_OPERATIONS} changes at a time.`,
    );
  }

  const serverTime = deps.clock.now();
  const expiresAt = addDays(serverTime, SYNC_RECEIPT_RETENTION_DAYS);
  const results: SyncPushResultItem[] = [];

  for (const op of input.operations) {
    const envelopeError = validateOperationEnvelope(op);
    if (envelopeError !== null) {
      results.push({
        operationId: op.operationId,
        status: "rejected",
        reason: envelopeError,
      });
      continue;
    }

    const existingReceipt = await deps.receipts.findByOwnerOperation(ownerId, op.operationId);
    const canReserveAtomically =
      typeof deps.receipts.reserve === "function" && typeof deps.receipts.finalize === "function";
    const staleBefore = new Date(serverTime.getTime() - STALE_PENDING_RECEIPT_MS);

    if (canReserveAtomically) {
      const pendingReceipt: SyncReceiptRecord = {
        ownerId,
        operationId: op.operationId,
        deviceId: op.deviceId,
        sequence: op.sequence,
        entityType: op.entityType,
        entityPublicId: op.entityPublicId,
        operationType: op.operationType,
        status: "duplicate",
        errorCode: SYNC_RECEIPT_PENDING_REASON,
        completedAt: serverTime,
        expiresAt,
      };

      let reserved = false;
      if (existingReceipt !== null) {
        const canReclaimExisting =
          isPendingReceipt(existingReceipt) &&
          typeof deps.receipts.reclaimStalePending === "function" &&
          existingReceipt.completedAt.getTime() <= staleBefore.getTime();
        if (!canReclaimExisting) {
          results.push(receiptToResult(existingReceipt));
          continue;
        }
        const reclaimed = await deps.receipts.reclaimStalePending?.(pendingReceipt, staleBefore);
        if (reclaimed === null || reclaimed === undefined) {
          const winner = await deps.receipts.findByOwnerOperation(ownerId, op.operationId);
          results.push(receiptToResult(winner ?? existingReceipt));
          continue;
        }
        reserved = true;
      }

      if (!reserved) {
        try {
          await deps.receipts.reserve?.(pendingReceipt);
        } catch (err) {
          if (err instanceof ConflictError) {
            let reclaimed: SyncReceiptRecord | null = null;
            if (typeof deps.receipts.reclaimStalePending === "function") {
              reclaimed = await deps.receipts.reclaimStalePending(pendingReceipt, staleBefore);
            }
            if (reclaimed === null) {
              const winner = await deps.receipts.findByOwnerOperation(ownerId, op.operationId);
              if (winner !== null) {
                results.push(receiptToResult(winner));
                continue;
              }
              results.push({
                operationId: op.operationId,
                status: "duplicate",
                reason: SYNC_RECEIPT_PENDING_REASON,
              });
              continue;
            }
          } else {
            throw err;
          }
        }
      }

      let outcome: ApplyOutcome;
      try {
        outcome = await applySyncOperation(deps, ownerId, op, serverTime);
      } catch (applyErr) {
        if (typeof deps.receipts.releasePending === "function") {
          try {
            await deps.receipts.releasePending(ownerId, op.operationId);
          } catch (releaseErr) {
            deps.logger.error("sync.receipt_release_failed", {
              ownerId,
              operationId: op.operationId,
              error: releaseErr instanceof Error ? releaseErr.message : String(releaseErr),
            });
          }
        }
        throw applyErr;
      }

      const finalReceipt: SyncReceiptRecord = {
        ownerId,
        operationId: op.operationId,
        deviceId: op.deviceId,
        sequence: op.sequence,
        entityType: op.entityType,
        entityPublicId: op.entityPublicId,
        operationType: op.operationType,
        status: outcome.status,
        ...(outcome.serverRevision !== undefined ? { resultRevision: outcome.serverRevision } : {}),
        ...(outcome.conflictId !== undefined ? { conflictId: outcome.conflictId } : {}),
        ...(outcome.reason !== undefined ? { errorCode: outcome.reason } : {}),
        completedAt: serverTime,
        expiresAt,
      };

      try {
        await deps.receipts.finalize?.(finalReceipt);
      } catch (finalizeErr) {
        // Do NOT release the pending receipt after the mutation succeeded;
        // keeping it prevents double-applying on client retry.
        deps.logger.error("sync.receipt_finalize_failed", {
          ownerId,
          operationId: op.operationId,
          error: finalizeErr instanceof Error ? finalizeErr.message : String(finalizeErr),
        });
      }

      results.push({
        operationId: op.operationId,
        status: outcome.status,
        ...(outcome.serverRevision !== undefined ? { serverRevision: outcome.serverRevision } : {}),
        ...(outcome.conflictId !== undefined ? { conflictId: outcome.conflictId } : {}),
        ...(outcome.reason !== undefined ? { reason: outcome.reason } : {}),
      });
      continue;
    }

    if (existingReceipt !== null) {
      results.push(receiptToResult(existingReceipt));
      continue;
    }

    // Fallback compatibility path for legacy SyncReceiptRepository adapters without reserve/finalize.
    const outcome = await applySyncOperation(deps, ownerId, op, serverTime);

    const receipt: SyncReceiptRecord = {
      ownerId,
      operationId: op.operationId,
      deviceId: op.deviceId,
      sequence: op.sequence,
      entityType: op.entityType,
      entityPublicId: op.entityPublicId,
      operationType: op.operationType,
      status: outcome.status,
      ...(outcome.serverRevision !== undefined ? { resultRevision: outcome.serverRevision } : {}),
      ...(outcome.conflictId !== undefined ? { conflictId: outcome.conflictId } : {}),
      ...(outcome.reason !== undefined ? { errorCode: outcome.reason } : {}),
      completedAt: serverTime,
      expiresAt,
    };

    try {
      await deps.receipts.create(receipt);
      results.push({
        operationId: op.operationId,
        status: outcome.status,
        ...(outcome.serverRevision !== undefined ? { serverRevision: outcome.serverRevision } : {}),
        ...(outcome.conflictId !== undefined ? { conflictId: outcome.conflictId } : {}),
        ...(outcome.reason !== undefined ? { reason: outcome.reason } : {}),
      });
    } catch (err) {
      if (err instanceof ConflictError) {
        const winner = await deps.receipts.findByOwnerOperation(ownerId, op.operationId);
        if (winner !== null) {
          results.push(receiptToResult(winner));
          continue;
        }
        results.push({
          operationId: op.operationId,
          status: "duplicate",
        });
        continue;
      }
      throw err;
    }
  }

  deps.logger.info("sync.push", {
    ownerId,
    count: input.operations.length,
  });

  return { results, serverTime };
}

export async function pullSyncChanges(
  deps: SyncUseCaseDeps,
  input: PullSyncChangesInput,
): Promise<PullSyncChangesResult> {
  const ownerId = assertActiveActor(input.actor);
  const limit = isValidPageLimit(input.limit, SYNC_PULL_DEFAULT_LIMIT, SYNC_PULL_MAX_LIMIT);
  const decoded =
    input.cursor !== undefined ? decodeSyncCursor(input.cursor) : { v: 1 as const, watermarks: {} };

  const perEntityLists = await Promise.all(
    SYNC_ENTITY_TYPES.map((entityType) =>
      deps.pull.listEntityChangesAfter(
        ownerId,
        entityType,
        decoded.watermarks[entityType] ?? null,
        limit + 1,
      ),
    ),
  );

  const merged: SyncPullEntityChange[] = [];
  for (const list of perEntityLists) {
    for (const item of list) {
      merged.push(item);
    }
  }

  merged.sort((a, b) => {
    const timeDiff = a.updatedAt.getTime() - b.updatedAt.getTime();
    if (timeDiff !== 0) return timeDiff;
    if (a.entityType !== b.entityType) {
      return a.entityType < b.entityType ? -1 : 1;
    }
    return a.entityPublicId < b.entityPublicId ? -1 : a.entityPublicId > b.entityPublicId ? 1 : 0;
  });

  const hasMore = merged.length > limit;
  const pageItems = merged.slice(0, limit);

  let nextCursor: string | null = input.cursor ?? null;
  if (pageItems.length > 0) {
    const nextWatermarks: Partial<Record<SyncEntityType, SyncEntityWatermark>> = {
      ...decoded.watermarks,
    };
    for (const item of pageItems) {
      nextWatermarks[item.entityType] = {
        ts: item.updatedAt.toISOString(),
        id: item.entityPublicId,
      };
    }
    nextCursor = encodeSyncCursor({ v: 1, watermarks: nextWatermarks });
  }

  return {
    items: pageItems,
    nextCursor,
    hasMore,
    serverTime: deps.clock.now(),
  };
}

export async function getSyncStatus(
  deps: SyncUseCaseDeps,
  input: GetSyncStatusInput,
): Promise<SyncStatusResult> {
  const ownerId = assertActiveActor(input.actor);
  const [openConflictCount, lastAppliedAt] = await Promise.all([
    deps.conflicts.countOpenByOwner(ownerId),
    deps.receipts.getLatestAppliedAt(ownerId),
  ]);
  return {
    serverTime: deps.clock.now(),
    openConflictCount,
    lastAppliedAt,
    serverSchemaVersion: SYNC_SERVER_SCHEMA_VERSION,
  };
}

export async function listSyncConflicts(
  deps: SyncUseCaseDeps,
  input: ListSyncConflictsInput,
): Promise<CursorPage<SyncConflictRecord>> {
  const ownerId = assertActiveActor(input.actor);
  const limit = isValidPageLimit(input.limit, SYNC_PULL_DEFAULT_LIMIT, SYNC_PULL_MAX_LIMIT);
  return deps.conflicts.listByOwner(ownerId, {
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
    limit,
  });
}

export async function resolveSyncConflict(
  deps: SyncUseCaseDeps,
  input: ResolveSyncConflictInput,
): Promise<SyncConflictRecord> {
  const ownerId = assertActiveActor(input.actor);

  if (!isSyncConflictResolutionChoice(input.choice)) {
    throw new ValidationError("Please choose how you'd like to keep this item.");
  }
  if (!Number.isInteger(input.expectedServerRevision) || input.expectedServerRevision < 0) {
    throw new ValidationError("This item changed elsewhere. Please refresh and try again.");
  }
  if (input.choice === "manual_merge" && !isPlainObject(input.mergedPayload)) {
    throw new ValidationError("Please provide the combined version before saving.");
  }

  if (input.operationId !== undefined) {
    const existingReceipt = await deps.receipts.findByOwnerOperation(ownerId, input.operationId);
    if (existingReceipt !== null) {
      const existingConflict = await deps.conflicts.findByConflictId(ownerId, input.conflictId);
      if (existingConflict !== null) return existingConflict;
    }
  }

  const conflict = await deps.conflicts.findByConflictId(ownerId, input.conflictId);
  if (conflict === null) {
    throw new NotFoundError("We couldn't find that sync conflict. It may already be resolved.");
  }
  if (conflict.status === "resolved") {
    throw new ConflictError("This sync conflict was already resolved.");
  }

  const now = deps.clock.now();
  let resolvedRevision: number;

  if (conflict.entityType === "annotation") {
    const current = await deps.annotations.findByPublicId(ownerId, conflict.entityPublicId, {
      includeDeleted: true,
    });
    if (current === null) {
      throw new NotFoundError("We couldn't find that note or highlight.");
    }
    if (current.revision !== input.expectedServerRevision) {
      throw new ConflictError(
        "This item was updated on another device. Please refresh and choose again.",
      );
    }
    if (input.choice === "keep_server") {
      resolvedRevision = current.revision;
    } else {
      const sourcePayload =
        input.choice === "keep_device" ? conflict.clientPayload : input.mergedPayload;
      if (sourcePayload === undefined) {
        throw new ValidationError("Please provide the combined version before saving.");
      }
      const rev = nextRevision(current.revision);
      const patchOrErr = buildAnnotationPatchFromPayload(sourcePayload, rev, now);
      if (typeof patchOrErr === "string") {
        throw new ValidationError("We couldn't save your merged changes. Please check them and try again.");
      }
      const updated = await deps.annotations.update(ownerId, conflict.entityPublicId, {
        ...patchOrErr,
        deletedAt: null,
      });
      resolvedRevision = updated?.revision ?? rev;
    }
  } else {
    const current = await deps.vocabulary.findByPublicId(ownerId, conflict.entityPublicId, {
      includeDeleted: true,
    });
    if (current === null) {
      throw new NotFoundError("We couldn't find that saved word.");
    }
    if (current.revision !== input.expectedServerRevision) {
      throw new ConflictError(
        "This item was updated on another device. Please refresh and choose again.",
      );
    }
    if (input.choice === "keep_server") {
      resolvedRevision = current.revision;
    } else {
      const sourcePayload =
        input.choice === "keep_device" ? conflict.clientPayload : input.mergedPayload;
      if (sourcePayload === undefined) {
        throw new ValidationError("Please provide the combined version before saving.");
      }
      const rev = nextRevision(current.revision);
      const patchOrErr = buildVocabularyPatchFromPayload(sourcePayload, rev, now);
      if (typeof patchOrErr === "string") {
        throw new ValidationError("We couldn't save your merged changes. Please check them and try again.");
      }
      const updated = await deps.vocabulary.update(ownerId, conflict.entityPublicId, {
        ...patchOrErr,
        deletedAt: null,
      });
      resolvedRevision = updated?.revision ?? rev;
    }
  }

  const resolved = await deps.conflicts.markResolved(ownerId, input.conflictId, {
    resolution: input.choice,
    resolvedRevision,
    resolvedAt: now,
    updatedAt: now,
    expiresAt: addDays(now, SYNC_CONFLICT_RESOLVED_RETENTION_DAYS),
  });
  if (resolved === null) {
    throw new NotFoundError("We couldn't find that sync conflict. It may already be resolved.");
  }

  if (input.operationId !== undefined) {
    try {
      await deps.receipts.create({
        ownerId,
        operationId: input.operationId,
        deviceId: conflict.deviceId,
        sequence: 0,
        entityType: conflict.entityType,
        entityPublicId: conflict.entityPublicId,
        operationType: "update",
        status: "applied",
        resultRevision: resolvedRevision,
        conflictId: conflict.conflictId,
        completedAt: now,
        expiresAt: addDays(now, SYNC_RECEIPT_RETENTION_DAYS),
      });
    } catch (err) {
      if (!(err instanceof ConflictError)) throw err;
    }
  }

  return resolved;
}
