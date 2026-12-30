import type { ReadingProgress, UpsertReadingProgressRequest } from "@lector/contracts";
import type { LibraryApiClient } from "../library/api.js";
import { anchorsEqual, clampProgress, getSafeLocalStorage } from "./reader-ui-constants.js";

const BASE_KEY_PREFIX = "lector:progress:v1:";
const ACCOUNT_KEY_SEGMENT = "acc:";

export interface LocalProgressSnapshot {
  readonly bookId: string;
  readonly progress: number;
  readonly anchor?: UpsertReadingProgressRequest["anchor"];
  readonly clientTimestamp: string;
  readonly lastReadAt: string;
  readonly revision?: number;
  readonly pendingSync: boolean;
}

export interface LocalProgressWriteInput {
  readonly progress: number;
  readonly anchor?: UpsertReadingProgressRequest["anchor"];
  readonly clientTimestamp: string;
  readonly lastReadAt?: string;
  readonly revision?: number;
  readonly pendingSync?: boolean;
}

export type LocalProgressChangeEvent =
  | {
      readonly type: "set";
      readonly accountId: string | null;
      readonly bookId: string;
      readonly snapshot: LocalProgressSnapshot;
    }
  | {
      readonly type: "remove";
      readonly accountId: string | null;
      readonly bookId: string;
    }
  | {
      readonly type: "clear";
      readonly accountId: string | null;
    };

export type ReconcileResult =
  | {
      readonly winner: "local";
      readonly snapshot: LocalProgressSnapshot;
      readonly shouldPush: boolean;
    }
  | {
      readonly winner: "server";
      readonly snapshot: LocalProgressSnapshot | null;
      readonly shouldPush: false;
    }
  | {
      readonly winner: "none";
      readonly snapshot: null;
      readonly shouldPush: false;
    };

type ProgressListener = (event: LocalProgressChangeEvent) => void;

const listeners = new Set<ProgressListener>();
const flushInFlightByScope = new Map<string, Promise<number>>();
let storageListenerAttached = false;

function normalizeAccountId(accountId?: string | null): string | null {
  if (typeof accountId !== "string") {
    return null;
  }
  const trimmed = accountId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function getScopePrefix(accountId?: string | null): string {
  const normalized = normalizeAccountId(accountId);
  if (normalized === null) {
    return BASE_KEY_PREFIX;
  }
  return `${BASE_KEY_PREFIX}${ACCOUNT_KEY_SEGMENT}${encodeURIComponent(normalized)}:`;
}

export function getLocalProgressStorageKey(bookId: string, accountId?: string | null): string {
  return `${getScopePrefix(accountId)}${bookId}`;
}

function parseStorageKey(
  key: string,
): { readonly accountId: string | null; readonly bookId: string } | null {
  if (!key.startsWith(BASE_KEY_PREFIX)) {
    return null;
  }
  const rest = key.slice(BASE_KEY_PREFIX.length);
  if (rest.startsWith(ACCOUNT_KEY_SEGMENT)) {
    const afterSegment = rest.slice(ACCOUNT_KEY_SEGMENT.length);
    const colonIdx = afterSegment.indexOf(":");
    if (colonIdx <= 0 || colonIdx >= afterSegment.length - 1) {
      return null;
    }
    try {
      const accountId = decodeURIComponent(afterSegment.slice(0, colonIdx));
      const bookId = afterSegment.slice(colonIdx + 1);
      return accountId.length > 0 && bookId.length > 0 ? { accountId, bookId } : null;
    } catch {
      return null;
    }
  }
  return rest.length > 0 ? { accountId: null, bookId: rest } : null;
}

function parseSnapshot(bookId: string, raw: string | null): LocalProgressSnapshot | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<LocalProgressSnapshot>;
    if (
      typeof parsed.progress !== "number" ||
      !Number.isFinite(parsed.progress) ||
      typeof parsed.clientTimestamp !== "string"
    ) {
      return null;
    }
    const lastReadAt =
      typeof parsed.lastReadAt === "string" ? parsed.lastReadAt : parsed.clientTimestamp;
    // Existing pre-upgrade entries without `pendingSync` default to true so
    // uncommitted local progress is preserved and synced on next online fetch.
    const pendingSync = typeof parsed.pendingSync === "boolean" ? parsed.pendingSync : true;
    return {
      bookId:
        typeof parsed.bookId === "string" && parsed.bookId.length > 0 ? parsed.bookId : bookId,
      progress: clampProgress(parsed.progress),
      ...(parsed.anchor !== undefined ? { anchor: parsed.anchor } : {}),
      clientTimestamp: parsed.clientTimestamp,
      lastReadAt,
      ...(typeof parsed.revision === "number" && Number.isFinite(parsed.revision)
        ? { revision: parsed.revision }
        : {}),
      pendingSync,
    };
  } catch {
    return null;
  }
}

function parseTimestampMs(iso: string | undefined): number {
  if (!iso) {
    return Number.NaN;
  }
  return Date.parse(iso);
}

function snapshotsEqual(a: LocalProgressSnapshot | null, b: LocalProgressSnapshot): boolean {
  if (!a) {
    return false;
  }
  return (
    a.bookId === b.bookId &&
    a.progress === b.progress &&
    a.clientTimestamp === b.clientTimestamp &&
    a.lastReadAt === b.lastReadAt &&
    a.revision === b.revision &&
    a.pendingSync === b.pendingSync &&
    anchorsEqual(a.anchor, b.anchor)
  );
}

function emit(event: LocalProgressChangeEvent): void {
  for (const listener of listeners) {
    listener(event);
  }
}

function handleWindowStorageEvent(event: StorageEvent): void {
  if (event.storageArea !== undefined && event.storageArea !== null) {
    const storage = getSafeLocalStorage();
    if (storage && event.storageArea !== storage) {
      return;
    }
  }
  if (event.key === null) {
    emit({ type: "clear", accountId: null });
    return;
  }
  const parsedKey = parseStorageKey(event.key);
  if (!parsedKey) {
    return;
  }
  if (event.newValue === null) {
    emit({ type: "remove", accountId: parsedKey.accountId, bookId: parsedKey.bookId });
    return;
  }
  const snapshot = parseSnapshot(parsedKey.bookId, event.newValue);
  if (snapshot) {
    emit({
      type: "set",
      accountId: parsedKey.accountId,
      bookId: parsedKey.bookId,
      snapshot,
    });
  }
}

function ensureStorageListener(): void {
  if (storageListenerAttached || typeof window === "undefined") {
    return;
  }
  window.addEventListener("storage", handleWindowStorageEvent);
  storageListenerAttached = true;
}

function teardownStorageListenerIfIdle(): void {
  if (!storageListenerAttached || listeners.size > 0 || typeof window === "undefined") {
    return;
  }
  window.removeEventListener("storage", handleWindowStorageEvent);
  storageListenerAttached = false;
}

export function isBrowserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export function isReadingProgressRecord(value: unknown): value is ReadingProgress {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Partial<ReadingProgress>;
  const hasValidRevision =
    candidate.revision === undefined ||
    (typeof candidate.revision === "number" && Number.isFinite(candidate.revision));
  const hasValidFormat =
    candidate.anchor === undefined ||
    (typeof candidate.anchor === "object" &&
      candidate.anchor !== null &&
      typeof candidate.anchor.kind === "string");
  return (
    typeof candidate.bookId === "string" &&
    typeof candidate.progress === "number" &&
    Number.isFinite(candidate.progress) &&
    typeof candidate.lastReadAt === "string" &&
    typeof candidate.updatedAt === "string" &&
    hasValidRevision &&
    hasValidFormat
  );
}

export function readLocalProgress(
  bookId: string,
  accountId?: string | null,
): LocalProgressSnapshot | null {
  const storage = getSafeLocalStorage();
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(getLocalProgressStorageKey(bookId, accountId));
    return parseSnapshot(bookId, raw);
  } catch {
    return null;
  }
}

export function readAllLocalProgress(
  accountId?: string | null,
): Record<string, LocalProgressSnapshot> {
  const storage = getSafeLocalStorage();
  if (!storage) {
    return {};
  }
  const normalizedAccount = normalizeAccountId(accountId);
  const result: Record<string, LocalProgressSnapshot> = {};
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (!key) {
        continue;
      }
      const parsedKey = parseStorageKey(key);
      if (!parsedKey || parsedKey.accountId !== normalizedAccount) {
        continue;
      }
      const snapshot = parseSnapshot(parsedKey.bookId, storage.getItem(key));
      if (snapshot) {
        result[parsedKey.bookId] = snapshot;
      }
    }
  } catch {
    // Ignore storage access errors.
  }
  return result;
}

export function writeLocalProgress(
  bookId: string,
  input: LocalProgressWriteInput,
  accountId?: string | null,
): LocalProgressSnapshot {
  const normalizedAccount = normalizeAccountId(accountId);
  const lastReadAt = input.lastReadAt ?? input.clientTimestamp;
  const snapshot: LocalProgressSnapshot = {
    bookId,
    progress: clampProgress(input.progress),
    ...(input.anchor !== undefined ? { anchor: input.anchor } : {}),
    clientTimestamp: input.clientTimestamp,
    lastReadAt,
    ...(typeof input.revision === "number" && Number.isFinite(input.revision)
      ? { revision: input.revision }
      : {}),
    pendingSync: input.pendingSync ?? true,
  };

  const storage = getSafeLocalStorage();
  if (storage) {
    try {
      storage.setItem(
        getLocalProgressStorageKey(bookId, normalizedAccount),
        JSON.stringify(snapshot),
      );
    } catch {
      // Ignore storage quota/privacy errors.
    }
  }

  emit({
    type: "set",
    accountId: normalizedAccount,
    bookId,
    snapshot,
  });

  return snapshot;
}

export function removeLocalProgress(bookId: string, accountId?: string | null): void {
  const normalizedAccount = normalizeAccountId(accountId);
  const storage = getSafeLocalStorage();
  if (storage) {
    try {
      storage.removeItem(getLocalProgressStorageKey(bookId, normalizedAccount));
    } catch {
      // Ignore storage errors.
    }
  }
  emit({
    type: "remove",
    accountId: normalizedAccount,
    bookId,
  });
}

export function clearAccountLocalProgress(accountId?: string | null): void {
  const normalizedAccount = normalizeAccountId(accountId);
  const storage = getSafeLocalStorage();
  if (storage) {
    try {
      const keysToDelete: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (!key) {
          continue;
        }
        const parsedKey = parseStorageKey(key);
        if (parsedKey && parsedKey.accountId === normalizedAccount) {
          keysToDelete.push(key);
        }
      }
      for (const key of keysToDelete) {
        storage.removeItem(key);
      }
    } catch {
      // Ignore storage errors.
    }
  }
  emit({
    type: "clear",
    accountId: normalizedAccount,
  });
}

function getServerTimestampMs(record: ReadingProgress): number {
  const lastReadMs = parseTimestampMs(record.lastReadAt);
  if (Number.isFinite(lastReadMs)) {
    return lastReadMs;
  }
  return parseTimestampMs(record.updatedAt);
}

function serverRecordToSnapshot(record: ReadingProgress): LocalProgressSnapshot {
  return {
    bookId: record.bookId,
    progress: clampProgress(record.progress),
    ...(record.anchor !== undefined ? { anchor: record.anchor } : {}),
    clientTimestamp: record.lastReadAt,
    lastReadAt: record.lastReadAt,
    revision: record.revision,
    pendingSync: false,
  };
}

export function markLocalProgressSynced(
  bookId: string,
  serverRecord: ReadingProgress,
  accountId?: string | null,
): LocalProgressSnapshot | null {
  const current = readLocalProgress(bookId, accountId);
  const serverMs = getServerTimestampMs(serverRecord);
  const localMs = parseTimestampMs(current?.clientTimestamp);
  if (current && Number.isFinite(localMs) && Number.isFinite(serverMs) && localMs > serverMs) {
    // A newer local page turn happened while the PUT was in flight; keep it dirty.
    return current;
  }
  const next = serverRecordToSnapshot(serverRecord);
  if (snapshotsEqual(current, next)) {
    return current;
  }
  return writeLocalProgress(
    bookId,
    {
      progress: next.progress,
      ...(next.anchor !== undefined ? { anchor: next.anchor } : {}),
      clientTimestamp: next.clientTimestamp,
      lastReadAt: next.lastReadAt,
      ...(next.revision !== undefined ? { revision: next.revision } : {}),
      pendingSync: false,
    },
    accountId,
  );
}

export function reconcileServerProgress(
  bookId: string,
  serverRecord: ReadingProgress | null,
  accountId?: string | null,
): ReconcileResult {
  const local = readLocalProgress(bookId, accountId);

  if (serverRecord === null) {
    if (!local) {
      return { winner: "none", snapshot: null, shouldPush: false };
    }
    if (local.pendingSync) {
      return { winner: "local", snapshot: local, shouldPush: true };
    }
    removeLocalProgress(bookId, accountId);
    return { winner: "server", snapshot: null, shouldPush: false };
  }

  const serverMs = getServerTimestampMs(serverRecord);
  const localMs = parseTimestampMs(local?.clientTimestamp);
  const localWins =
    local !== null &&
    (local.pendingSync
      ? !Number.isFinite(serverMs) || !Number.isFinite(localMs) || localMs >= serverMs
      : Number.isFinite(localMs) && (!Number.isFinite(serverMs) || localMs > serverMs));

  if (localWins && local) {
    return {
      winner: "local",
      snapshot: local,
      shouldPush: true,
    };
  }

  const next = serverRecordToSnapshot(serverRecord);
  if (!snapshotsEqual(local, next)) {
    writeLocalProgress(
      bookId,
      {
        progress: next.progress,
        ...(next.anchor !== undefined ? { anchor: next.anchor } : {}),
        clientTimestamp: next.clientTimestamp,
        lastReadAt: next.lastReadAt,
        ...(next.revision !== undefined ? { revision: next.revision } : {}),
        pendingSync: false,
      },
      accountId,
    );
  }
  return {
    winner: "server",
    snapshot: next,
    shouldPush: false,
  };
}

export function listPendingLocalProgress(accountId?: string | null): LocalProgressSnapshot[] {
  const all = readAllLocalProgress(accountId);
  return Object.values(all)
    .filter((entry) => entry.pendingSync)
    .sort((a, b) => a.clientTimestamp.localeCompare(b.clientTimestamp));
}

export function toUpsertProgressPayload(
  snapshot: LocalProgressSnapshot,
): UpsertReadingProgressRequest {
  return {
    progress: clampProgress(snapshot.progress),
    ...(snapshot.anchor !== undefined ? { anchor: snapshot.anchor } : {}),
    clientTimestamp: snapshot.clientTimestamp,
  };
}

export async function flushPendingLocalProgress(
  api: Pick<LibraryApiClient, "upsertProgress">,
  accountId?: string | null,
): Promise<number> {
  if (isBrowserOffline()) {
    return 0;
  }
  const scopeKey = getScopePrefix(accountId);
  const existing = flushInFlightByScope.get(scopeKey);
  if (existing) {
    return existing;
  }

  const run = (async () => {
    const pending = listPendingLocalProgress(accountId);
    let syncedCount = 0;
    for (const snapshot of pending) {
      if (isBrowserOffline()) {
        break;
      }
      try {
        const record = await api.upsertProgress(snapshot.bookId, toUpsertProgressPayload(snapshot));
        if (isReadingProgressRecord(record)) {
          markLocalProgressSynced(snapshot.bookId, record, accountId);
        } else {
          // Handle minimal mock responses in tests safely without losing newer edits.
          const current = readLocalProgress(snapshot.bookId, accountId);
          if (current && current.clientTimestamp === snapshot.clientTimestamp) {
            writeLocalProgress(
              snapshot.bookId,
              {
                progress: current.progress,
                ...(current.anchor !== undefined ? { anchor: current.anchor } : {}),
                clientTimestamp: current.clientTimestamp,
                lastReadAt: current.lastReadAt,
                ...(current.revision !== undefined ? { revision: current.revision } : {}),
                pendingSync: false,
              },
              accountId,
            );
          }
        }
        syncedCount += 1;
      } catch {
        // Leave pendingSync=true so the next reconnect/focus retries it.
      }
    }
    return syncedCount;
  })();

  flushInFlightByScope.set(scopeKey, run);
  try {
    return await run;
  } finally {
    if (flushInFlightByScope.get(scopeKey) === run) {
      flushInFlightByScope.delete(scopeKey);
    }
  }
}

export function subscribeLocalProgress(
  listener: ProgressListener,
  accountId?: string | null,
): () => void {
  const hasFilter = accountId !== undefined;
  const normalizedFilter = normalizeAccountId(accountId);
  const wrapped: ProgressListener = hasFilter
    ? (event) => {
        if (event.type === "clear" && event.accountId === null) {
          listener(event);
          return;
        }
        if (event.accountId === normalizedFilter) {
          listener(event);
        }
      }
    : listener;

  listeners.add(wrapped);
  ensureStorageListener();

  return () => {
    listeners.delete(wrapped);
    teardownStorageListenerIfIdle();
  };
}

export function toProgressNumberMap(
  snapshots: Readonly<Record<string, LocalProgressSnapshot | null>>,
): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const [bookId, snapshot] of Object.entries(snapshots)) {
    out[bookId] = snapshot ? snapshot.progress : null;
  }
  return out;
}
