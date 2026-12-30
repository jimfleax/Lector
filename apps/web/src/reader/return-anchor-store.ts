import { clampProgress, getSafeLocalStorage } from "./reader-ui-constants.js";

export const RETURN_JUMP_THRESHOLD = 0.005;
export const MAX_JUMP_DOTS = 5;
export const RETURN_ANCHOR_STORAGE_PREFIX = "lector:return-anchor:";

export type ReturnAnchorSource = "jump" | "cloud-sync";

export type ReturnJumpSource =
  "scrub" | "toc" | "jump-dialog" | "footnote" | "internal-link" | "catch-up" | "dot" | "other";

export interface ReturnPositionPoint {
  readonly progress: number;
  readonly locator?: string | undefined;
  readonly label?: string | undefined;
  readonly chapterLabel?: string | undefined;
  readonly pageNumber?: number | undefined;
}

export interface ReturnAnchor {
  readonly progress: number;
  readonly locator?: string | undefined;
  readonly label?: string | undefined;
  readonly chapterLabel?: string | undefined;
  readonly pageNumber?: number | undefined;
  readonly source: ReturnAnchorSource;
  readonly jumpSource?: ReturnJumpSource | undefined;
  readonly cloudAnchor?: ReturnPositionPoint | undefined;
  readonly createdAt: string;
}

export interface JumpDot {
  readonly id: string;
  readonly progress: number;
  readonly locator?: string | undefined;
  readonly label?: string | undefined;
  readonly chapterLabel?: string | undefined;
  readonly pageNumber?: number | undefined;
  readonly source?: ReturnJumpSource | undefined;
  readonly createdAt: string;
}

export interface ReturnAnchorState {
  readonly active: ReturnAnchor | null;
  readonly recentDots: readonly JumpDot[];
}

export interface RecordTemporaryJumpInput {
  readonly origin: ReturnPositionPoint & {
    readonly source?: ReturnJumpSource | undefined;
    readonly createdAt?: string | undefined;
  };
  readonly destination: ReturnPositionPoint;
  readonly source?: ReturnJumpSource | undefined;
  readonly now?: Date | string | undefined;
  readonly storage?: Storage | null | undefined;
}

export interface ReturnToOriginResult {
  readonly anchor: ReturnAnchor | null;
  readonly state: ReturnAnchorState;
}

export interface CommitStayHereResult {
  readonly mutateCloud: boolean;
  readonly anchor: ReturnAnchor | null;
  readonly state: ReturnAnchorState;
}

export interface CloudProgressConflict {
  readonly local: ReturnPositionPoint;
  readonly cloud: ReturnPositionPoint;
  readonly delta: number;
  readonly direction: "ahead" | "behind";
}

const EMPTY_RETURN_STATE: ReturnAnchorState = {
  active: null,
  recentDots: [],
};

const VALID_JUMP_SOURCES = new Set<ReturnJumpSource>([
  "scrub",
  "toc",
  "jump-dialog",
  "footnote",
  "internal-link",
  "catch-up",
  "dot",
  "other",
]);

export function getReturnAnchorStorageKey(bookId: string): string {
  return `${RETURN_ANCHOR_STORAGE_PREFIX}${bookId}`;
}

export { clampProgress as clampReturnProgress };

const clampReturnProgress = clampProgress;

function normalizeOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeOptionalPageNumber(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) {
    return undefined;
  }
  return Math.floor(value);
}

function normalizeAnchorSource(value: unknown): ReturnAnchorSource {
  return value === "cloud-sync" ? "cloud-sync" : "jump";
}

function normalizeJumpSource(value: unknown): ReturnJumpSource | undefined {
  if (typeof value === "string" && VALID_JUMP_SOURCES.has(value as ReturnJumpSource)) {
    return value as ReturnJumpSource;
  }
  return undefined;
}

function normalizeIsoTimestamp(value: unknown, fallback: string): string {
  if (typeof value === "string" && value.trim().length > 0) {
    return value;
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  return fallback;
}

function parsePositionPoint(raw: unknown): ReturnPositionPoint | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const candidate = raw as Record<string, unknown>;
  if (typeof candidate.progress !== "number" || !Number.isFinite(candidate.progress)) {
    return null;
  }
  return {
    progress: clampReturnProgress(candidate.progress),
    locator: normalizeOptionalString(candidate.locator),
    label: normalizeOptionalString(candidate.label),
    chapterLabel: normalizeOptionalString(candidate.chapterLabel),
    pageNumber: normalizeOptionalPageNumber(candidate.pageNumber),
  };
}

function parseReturnAnchor(raw: unknown): ReturnAnchor | null {
  const point = parsePositionPoint(raw);
  if (!point) {
    return null;
  }
  const candidate = raw as Record<string, unknown>;
  const fallbackTime = new Date(0).toISOString();
  const source = normalizeAnchorSource(candidate.source);
  const jumpSource = normalizeJumpSource(candidate.jumpSource);
  const cloudAnchor = parsePositionPoint(candidate.cloudAnchor) ?? undefined;
  return {
    ...point,
    source,
    jumpSource,
    cloudAnchor,
    createdAt: normalizeIsoTimestamp(candidate.createdAt, fallbackTime),
  };
}

function parseJumpDot(raw: unknown, index: number): JumpDot | null {
  const point = parsePositionPoint(raw);
  if (!point) {
    return null;
  }
  const candidate = raw as Record<string, unknown>;
  const fallbackTime = new Date(0).toISOString();
  const id =
    normalizeOptionalString(candidate.id) ?? `dot-${Math.round(point.progress * 10000)}-${index}`;
  return {
    id,
    ...point,
    source: normalizeJumpSource(candidate.source),
    createdAt: normalizeIsoTimestamp(candidate.createdAt, fallbackTime),
  };
}

export function formatReturnAnchorLabel(
  anchor: Pick<ReturnAnchor, "progress" | "label" | "chapterLabel" | "pageNumber">,
): string {
  const explicitLabel = normalizeOptionalString(anchor.label);
  if (explicitLabel) {
    return explicitLabel;
  }
  const pageNumber = normalizeOptionalPageNumber(anchor.pageNumber);
  if (pageNumber !== undefined) {
    return `p. ${pageNumber}`;
  }
  const chapterLabel = normalizeOptionalString(anchor.chapterLabel);
  if (chapterLabel) {
    return chapterLabel;
  }
  return `${Math.round(clampReturnProgress(anchor.progress) * 100)}%`;
}

export function formatReturnDelta(currentProgress: number, originProgress: number): string {
  const delta = clampReturnProgress(currentProgress) - clampReturnProgress(originProgress);
  const absPercent = Math.round(Math.abs(delta) * 100);
  if (absPercent < 1) {
    return "";
  }
  return delta > 0 ? `${absPercent}% ahead` : `${absPercent}% back`;
}

export function isSignificantJump(
  origin: ReturnPositionPoint,
  destination: ReturnPositionPoint,
  threshold = RETURN_JUMP_THRESHOLD,
): boolean {
  const originProgress = clampReturnProgress(origin.progress);
  const destinationProgress = clampReturnProgress(destination.progress);
  const delta = Math.abs(destinationProgress - originProgress);
  if (delta >= threshold) {
    return true;
  }

  const originLocator = normalizeOptionalString(origin.locator);
  const destinationLocator = normalizeOptionalString(destination.locator);
  if (originLocator && destinationLocator && originLocator !== destinationLocator) {
    return true;
  }

  return false;
}

export function detectCloudProgressConflict(
  local: ReturnPositionPoint,
  cloud: ReturnPositionPoint,
  threshold = RETURN_JUMP_THRESHOLD,
): CloudProgressConflict | null {
  const localProgress = clampReturnProgress(local.progress);
  const cloudProgress = clampReturnProgress(cloud.progress);
  const delta = cloudProgress - localProgress;
  if (Math.abs(delta) < threshold) {
    return null;
  }
  return {
    local: {
      ...local,
      progress: localProgress,
    },
    cloud: {
      ...cloud,
      progress: cloudProgress,
    },
    delta,
    direction: delta > 0 ? "ahead" : "behind",
  };
}

export function loadReturnState(bookId: string, storage?: Storage | null): ReturnAnchorState {
  if (!bookId) {
    return EMPTY_RETURN_STATE;
  }
  const store = getSafeLocalStorage(storage);
  if (!store) {
    return EMPTY_RETURN_STATE;
  }
  try {
    const raw = store.getItem(getReturnAnchorStorageKey(bookId));
    if (!raw) {
      return EMPTY_RETURN_STATE;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return EMPTY_RETURN_STATE;
    }
    const record = parsed as Record<string, unknown>;
    const active = parseReturnAnchor(record.active);
    const rawDots = Array.isArray(record.recentDots) ? record.recentDots : [];
    const recentDots: JumpDot[] = [];
    for (let i = 0; i < rawDots.length; i += 1) {
      const dot = parseJumpDot(rawDots[i], i);
      if (dot) {
        recentDots.push(dot);
      }
      if (recentDots.length >= MAX_JUMP_DOTS) {
        break;
      }
    }
    return { active, recentDots };
  } catch {
    return EMPTY_RETURN_STATE;
  }
}

export function saveReturnState(
  bookId: string,
  state: ReturnAnchorState,
  storage?: Storage | null,
): boolean {
  if (!bookId) {
    return false;
  }
  const store = getSafeLocalStorage(storage);
  if (!store) {
    return false;
  }
  const key = getReturnAnchorStorageKey(bookId);
  try {
    if (!state.active && state.recentDots.length === 0) {
      store.removeItem(key);
      return true;
    }
    const normalized: ReturnAnchorState = {
      active: state.active
        ? {
            ...state.active,
            progress: clampReturnProgress(state.active.progress),
          }
        : null,
      recentDots: state.recentDots.slice(-MAX_JUMP_DOTS).map((dot) => ({
        ...dot,
        progress: clampReturnProgress(dot.progress),
      })),
    };
    store.setItem(key, JSON.stringify(normalized));
    return true;
  } catch {
    return false;
  }
}

export function clearReturnState(bookId: string, storage?: Storage | null): void {
  if (!bookId) {
    return;
  }
  const store = getSafeLocalStorage(storage);
  if (!store) {
    return;
  }
  try {
    store.removeItem(getReturnAnchorStorageKey(bookId));
  } catch {
    // Ignore storage removal errors (e.g., restricted/private mode).
  }
}

let jumpDotSeq = 0;

function createJumpDotId(progress: number, createdAt: string): string {
  jumpDotSeq = (jumpDotSeq + 1) % 1_000_000;
  const suffix =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : jumpDotSeq.toString(36);
  return `${Math.round(progress * 10000)}-${createdAt}-${suffix}`;
}

function appendJumpDot(
  existing: readonly JumpDot[],
  point: ReturnPositionPoint,
  source: ReturnJumpSource | undefined,
  createdAt: string,
): readonly JumpDot[] {
  const progress = clampReturnProgress(point.progress);
  const locator = normalizeOptionalString(point.locator);

  const filtered = existing.filter((dot) => {
    if (locator && dot.locator && dot.locator === locator) {
      return false;
    }
    return Math.abs(dot.progress - progress) >= RETURN_JUMP_THRESHOLD;
  });

  const nextDot: JumpDot = {
    id: createJumpDotId(progress, createdAt),
    progress,
    locator,
    label: normalizeOptionalString(point.label),
    chapterLabel: normalizeOptionalString(point.chapterLabel),
    pageNumber: normalizeOptionalPageNumber(point.pageNumber),
    source,
    createdAt,
  };

  return [...filtered, nextDot].slice(-MAX_JUMP_DOTS);
}

export function recordTemporaryJump(
  bookId: string,
  input: RecordTemporaryJumpInput,
): ReturnAnchorState {
  const current = loadReturnState(bookId, input.storage);
  if (!isSignificantJump(input.origin, input.destination)) {
    return current;
  }

  const nowIso = normalizeIsoTimestamp(input.now, new Date().toISOString());
  const jumpSource = normalizeJumpSource(input.source ?? input.origin.source);

  const active: ReturnAnchor =
    current.active ??
    ({
      progress: clampReturnProgress(input.origin.progress),
      locator: normalizeOptionalString(input.origin.locator),
      label: normalizeOptionalString(input.origin.label),
      chapterLabel: normalizeOptionalString(input.origin.chapterLabel),
      pageNumber: normalizeOptionalPageNumber(input.origin.pageNumber),
      source: "jump",
      jumpSource,
      createdAt: normalizeIsoTimestamp(input.origin.createdAt, nowIso),
    } satisfies ReturnAnchor);

  const recentDots = appendJumpDot(current.recentDots, input.origin, jumpSource, nowIso);
  const nextState: ReturnAnchorState = { active, recentDots };
  saveReturnState(bookId, nextState, input.storage);
  return nextState;
}

export function declineCloudSync(
  bookId: string,
  cloudAnchor: ReturnPositionPoint & { readonly createdAt?: string | undefined },
  storage?: Storage | null,
): ReturnAnchorState {
  const current = loadReturnState(bookId, storage);
  const nowIso = normalizeIsoTimestamp(cloudAnchor.createdAt, new Date().toISOString());
  const normalizedCloud: ReturnPositionPoint = {
    progress: clampReturnProgress(cloudAnchor.progress),
    locator: normalizeOptionalString(cloudAnchor.locator),
    label: normalizeOptionalString(cloudAnchor.label),
    chapterLabel: normalizeOptionalString(cloudAnchor.chapterLabel),
    pageNumber: normalizeOptionalPageNumber(cloudAnchor.pageNumber),
  };

  const active: ReturnAnchor = {
    ...normalizedCloud,
    source: "cloud-sync",
    cloudAnchor: normalizedCloud,
    createdAt: nowIso,
  };

  const nextState: ReturnAnchorState = {
    active,
    recentDots: current.recentDots,
  };
  saveReturnState(bookId, nextState, storage);
  return nextState;
}

export function resolveReturnToOrigin(
  bookId: string,
  storage?: Storage | null,
): ReturnToOriginResult {
  const current = loadReturnState(bookId, storage);
  clearReturnState(bookId, storage);
  return {
    anchor: current.active,
    state: EMPTY_RETURN_STATE,
  };
}

export function commitStayHere(
  bookId: string,
  currentAnchor?: ReturnAnchor | null,
  storage?: Storage | null,
): CommitStayHereResult {
  const resolvedAnchor =
    currentAnchor !== undefined ? currentAnchor : loadReturnState(bookId, storage).active;
  clearReturnState(bookId, storage);
  return {
    mutateCloud: resolvedAnchor?.source === "cloud-sync",
    anchor: resolvedAnchor,
    state: EMPTY_RETURN_STATE,
  };
}

/**
 * Guards which progress value should be persisted while a return anchor is active.
 * - For `"jump"` anchors: returns the locked reading origin so exploratory jumps never corrupt progress.
 * - For `"cloud-sync"` anchors: holds the synced cloud anchor progress untouched so local reading does
 *   not silently overwrite the cloud spot until the user explicitly chooses "Stay here".
 */
export function resolveProgressToPersist(
  currentProgress: number,
  returnAnchor: ReturnAnchor | null | undefined,
): number {
  if (returnAnchor && Number.isFinite(returnAnchor.progress)) {
    if (returnAnchor.source === "cloud-sync" && returnAnchor.cloudAnchor) {
      return clampReturnProgress(returnAnchor.cloudAnchor.progress);
    }
    return clampReturnProgress(returnAnchor.progress);
  }
  return clampReturnProgress(currentProgress);
}
