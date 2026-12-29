import { MAX_VALID_WPM, MIN_VALID_WPM, type ReadingSpeedSnapshot } from "@lector/reader-core";

export const READING_SPEED_STORAGE_PREFIX = "lector:reading-speed:v1";

interface StoredSpeedState {
  readonly globalBaselineWpm: number | null;
  readonly books: Record<string, ReadingSpeedSnapshot>;
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return null;
    }
    return window.localStorage;
  } catch {
    return null;
  }
}

function buildStorageKey(accountId?: string | null): string {
  const scope = accountId && accountId.trim().length > 0 ? accountId.trim() : "local";
  return `${READING_SPEED_STORAGE_PREFIX}:${scope}`;
}

function isValidWpm(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= MIN_VALID_WPM &&
    value <= MAX_VALID_WPM
  );
}

function sanitizeSnapshot(raw: unknown): ReadingSpeedSnapshot | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const candidate = raw as Record<string, unknown>;
  const emaWpm =
    candidate.emaWpm === null ? null : isValidWpm(candidate.emaWpm) ? candidate.emaWpm : null;
  const globalBaselineWpm = isValidWpm(candidate.globalBaselineWpm)
    ? Math.round(candidate.globalBaselineWpm)
    : null;
  const recentWpms = Array.isArray(candidate.recentWpms)
    ? candidate.recentWpms.filter(isValidWpm).slice(-20)
    : [];
  const sampleCount =
    typeof candidate.sampleCount === "number" &&
    Number.isFinite(candidate.sampleCount) &&
    candidate.sampleCount >= 0
      ? Math.floor(candidate.sampleCount)
      : recentWpms.length;
  const updatedAt =
    typeof candidate.updatedAt === "string" && candidate.updatedAt.length > 0
      ? candidate.updatedAt
      : new Date().toISOString();

  return {
    emaWpm,
    recentWpms,
    sampleCount,
    globalBaselineWpm,
    updatedAt,
  };
}

function readState(
  accountId?: string | null,
  storage: Storage | null = getSafeStorage(),
): StoredSpeedState {
  if (!storage) {
    return { globalBaselineWpm: null, books: {} };
  }
  try {
    const raw = storage.getItem(buildStorageKey(accountId));
    if (!raw) {
      return { globalBaselineWpm: null, books: {} };
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return { globalBaselineWpm: null, books: {} };
    }
    const candidate = parsed as Record<string, unknown>;
    const globalBaselineWpm = isValidWpm(candidate.globalBaselineWpm)
      ? Math.round(candidate.globalBaselineWpm)
      : null;
    const books: Record<string, ReadingSpeedSnapshot> = {};
    if (candidate.books && typeof candidate.books === "object") {
      for (const [bookId, value] of Object.entries(candidate.books as Record<string, unknown>)) {
        const sanitized = sanitizeSnapshot(value);
        if (sanitized) {
          books[bookId] = sanitized;
        }
      }
    }
    return { globalBaselineWpm, books };
  } catch {
    return { globalBaselineWpm: null, books: {} };
  }
}

function writeState(
  state: StoredSpeedState,
  accountId?: string | null,
  storage: Storage | null = getSafeStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(buildStorageKey(accountId), JSON.stringify(state));
  } catch {
    // Ignore quota/private-mode storage failures cleanly.
  }
}

export function readBookReadingSpeed(
  bookId: string,
  accountId?: string | null,
  storage: Storage | null = getSafeStorage(),
): ReadingSpeedSnapshot | null {
  if (!bookId) return null;
  const state = readState(accountId, storage);
  return state.books[bookId] ?? null;
}

export function readAllBookReadingSpeeds(
  accountId?: string | null,
  storage: Storage | null = getSafeStorage(),
): Record<string, ReadingSpeedSnapshot> {
  return { ...readState(accountId, storage).books };
}

export function writeBookReadingSpeed(
  bookId: string,
  snapshot: ReadingSpeedSnapshot,
  accountId?: string | null,
  storage: Storage | null = getSafeStorage(),
): void {
  if (!bookId) return;
  const sanitized = sanitizeSnapshot(snapshot);
  if (!sanitized) return;
  const state = readState(accountId, storage);
  const nextBooks: Record<string, ReadingSpeedSnapshot> = {
    ...state.books,
    [bookId]: sanitized,
  };
  writeState({ ...state, books: nextBooks }, accountId, storage);
}

export function readGlobalReadingSpeedWpm(
  accountId?: string | null,
  storage: Storage | null = getSafeStorage(),
): number | null {
  return readState(accountId, storage).globalBaselineWpm;
}

export function writeGlobalReadingSpeedWpm(
  wpm: number,
  accountId?: string | null,
  storage: Storage | null = getSafeStorage(),
): void {
  if (!isValidWpm(wpm)) {
    return;
  }
  const state = readState(accountId, storage);
  writeState({ ...state, globalBaselineWpm: Math.round(wpm) }, accountId, storage);
}

export function clearBookReadingSpeed(
  bookId: string,
  accountId?: string | null,
  storage: Storage | null = getSafeStorage(),
): void {
  if (!bookId) return;
  const state = readState(accountId, storage);
  if (!(bookId in state.books)) {
    return;
  }
  const nextBooks = { ...state.books };
  delete nextBooks[bookId];
  writeState({ ...state, books: nextBooks }, accountId, storage);
}

export function clearAllReadingSpeed(
  accountId?: string | null,
  storage: Storage | null = getSafeStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(buildStorageKey(accountId));
  } catch {
    // Ignore storage removal errors cleanly.
  }
}
