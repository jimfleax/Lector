import { getSafeLocalStorage } from "./storage.js";

export interface SwrCacheEntry<T> {
  data: T;
  sig: string;
  updatedAt: number;
}

export const PUBLIC_SWR_SCOPE = "public";

const STORAGE_PREFIX = "lector:swr:v1:";
const CHANNEL_NAME = "lector-swr-v1";
const DEFAULT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_MEMORY_CACHE_ENTRIES = 200;
const UPDATED_AT_REFRESH_THRESHOLD_MS = 60 * 1000;

export function normalizeSwrScope(accountId?: string | null): string | null {
  if (typeof accountId !== "string") {
    return null;
  }
  const trimmed = accountId.trim();
  return trimmed === "" ? null : trimmed;
}

interface InvalidationSubscription {
  scope: string;
  keyPrefix: string;
  sourceId?: string | undefined;
  listener: () => void;
}

interface SwrBroadcastMessage {
  type: "invalidate";
  scope: string;
  keyPrefix: string;
}

const memoryCache = new Map<string, SwrCacheEntry<unknown>>();
const listeners = new Set<InvalidationSubscription>();

let broadcastChannel: BroadcastChannel | null = null;
let broadcastChannelCtor: typeof BroadcastChannel | undefined;

function buildScopePrefix(scope: string): string {
  return `${STORAGE_PREFIX}${scope}:`;
}

function buildStorageKey(scope: string, key: string): string {
  return `${buildScopePrefix(scope)}${key}`;
}

function setMemoryEntry(storageKey: string, entry: SwrCacheEntry<unknown>): void {
  if (memoryCache.has(storageKey)) {
    memoryCache.delete(storageKey);
  }
  memoryCache.set(storageKey, entry);
  while (memoryCache.size > MAX_MEMORY_CACHE_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    memoryCache.delete(oldestKey);
  }
}

function getStorage(): Storage | null {
  return getSafeLocalStorage();
}

function readRawFromStorage(storageKey: string): SwrCacheEntry<unknown> | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(storageKey);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      "data" in parsed &&
      typeof (parsed as { sig?: unknown }).sig === "string" &&
      typeof (parsed as { updatedAt?: unknown }).updatedAt === "number"
    ) {
      return parsed as SwrCacheEntry<unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function writeRawToStorage(storageKey: string, entry: SwrCacheEntry<unknown>): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(storageKey, JSON.stringify(entry));
  } catch {
    // Ignore quota exceeded, private browsing, and serialization errors.
  }
}

function removeFromStorage(storageKey: string): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(storageKey);
  } catch {
    // Ignore storage access errors.
  }
}

function removePrefixFromStorage(fullPrefix: string): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (k?.startsWith(fullPrefix)) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) {
      storage.removeItem(k);
    }
  } catch {
    // Ignore storage access errors.
  }
}

function removePrefixFromMemory(fullPrefix: string): void {
  for (const k of memoryCache.keys()) {
    if (k.startsWith(fullPrefix)) {
      memoryCache.delete(k);
    }
  }
}

function prefixMatches(subscribedPrefix: string, targetPrefix: string): boolean {
  return targetPrefix.startsWith(subscribedPrefix) || subscribedPrefix.startsWith(targetPrefix);
}

function notifyLocalListeners(scope: string, keyPrefix: string, sourceId?: string): void {
  for (const sub of [...listeners]) {
    if (sub.scope !== scope || !prefixMatches(sub.keyPrefix, keyPrefix)) {
      continue;
    }
    if (sourceId !== undefined && sub.sourceId !== undefined && sub.sourceId === sourceId) {
      continue;
    }
    sub.listener();
  }
}

function getBroadcastChannel(): BroadcastChannel | null {
  try {
    const Ctor =
      typeof globalThis.BroadcastChannel === "function" ? globalThis.BroadcastChannel : undefined;
    if (!Ctor) {
      if (broadcastChannel) {
        try {
          broadcastChannel.close();
        } catch {
          // Ignore close errors.
        }
        broadcastChannel = null;
        broadcastChannelCtor = undefined;
      }
      return null;
    }

    if (broadcastChannel && broadcastChannelCtor === Ctor) {
      return broadcastChannel;
    }

    if (broadcastChannel) {
      try {
        broadcastChannel.close();
      } catch {
        // Ignore close errors.
      }
    }

    const channel = new Ctor(CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent<unknown>) => {
      const msg = event.data;
      if (
        msg &&
        typeof msg === "object" &&
        (msg as SwrBroadcastMessage).type === "invalidate" &&
        typeof (msg as SwrBroadcastMessage).scope === "string" &&
        typeof (msg as SwrBroadcastMessage).keyPrefix === "string"
      ) {
        const { scope, keyPrefix } = msg as SwrBroadcastMessage;
        removePrefixFromMemory(`${buildScopePrefix(scope)}${keyPrefix}`);
        notifyLocalListeners(scope, keyPrefix);
      }
    };
    broadcastChannel = channel;
    broadcastChannelCtor = Ctor;
    return channel;
  } catch {
    return null;
  }
}

function postInvalidation(scope: string, keyPrefix: string): void {
  const channel = getBroadcastChannel();
  if (!channel) return;
  try {
    const msg: SwrBroadcastMessage = { type: "invalidate", scope, keyPrefix };
    channel.postMessage(msg);
  } catch {
    // Ignore broadcast failures.
  }
}

function canonicalize(value: unknown, seen: WeakSet<object>): string {
  if (value === null) return "null";
  if (typeof value === "undefined") return "undefined";
  if (typeof value === "boolean" || typeof value === "number" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "bigint") return JSON.stringify(value.toString());
  if (typeof value !== "object") return "undefined";

  const obj = value as object;
  if (seen.has(obj)) return '"[Circular]"';
  seen.add(obj);

  try {
    if (Array.isArray(obj)) {
      const items = obj.map((item) => {
        const part = canonicalize(item, seen);
        return part === "undefined" ? "null" : part;
      });
      return `[${items.join(",")}]`;
    }

    if (obj instanceof Date) {
      return JSON.stringify(obj.toISOString());
    }

    const record = obj as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const entries: string[] = [];
    for (const key of keys) {
      const part = canonicalize(record[key], seen);
      if (part !== "undefined") {
        entries.push(`${JSON.stringify(key)}:${part}`);
      }
    }
    return `{${entries.join(",")}}`;
  } finally {
    seen.delete(obj);
  }
}

/**
 * Computes a deterministic canonical JSON signature for cache deduplication.
 */
export function computeSwrSignature(value: unknown): string {
  return canonicalize(value, new WeakSet<object>());
}

/**
 * Reads an account- or public-scoped SWR cache entry from memory or localStorage.
 * Returns null when missing, malformed, or expired beyond `maxAgeMs`.
 */
export function readSwrCache<T>(
  scope: string,
  key: string,
  opts?: { maxAgeMs?: number; now?: number },
): SwrCacheEntry<T> | null {
  const storageKey = buildStorageKey(scope, key);
  let entry = memoryCache.get(storageKey);

  if (!entry) {
    const fromStorage = readRawFromStorage(storageKey);
    if (fromStorage) {
      entry = fromStorage;
      setMemoryEntry(storageKey, fromStorage);
    }
  } else {
    // Refresh recency order for LRU eviction.
    setMemoryEntry(storageKey, entry);
  }

  if (!entry) return null;

  const maxAgeMs = opts?.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
  const now = opts?.now ?? Date.now();
  if (now - entry.updatedAt > maxAgeMs) {
    memoryCache.delete(storageKey);
    removeFromStorage(storageKey);
    return null;
  }

  return entry as SwrCacheEntry<T>;
}

/**
 * Writes an entry to memory and mirrors it to localStorage when the signature changes.
 * Returns the entry signature.
 */
export function writeSwrCache<T>(
  scope: string,
  key: string,
  data: T,
  opts?: { sig?: string; now?: number; broadcast?: boolean },
): string {
  const storageKey = buildStorageKey(scope, key);
  const sig = opts?.sig ?? computeSwrSignature(data);
  const now = opts?.now ?? Date.now();

  const existing = memoryCache.get(storageKey) ?? readRawFromStorage(storageKey);
  const signatureChanged = !existing || existing.sig !== sig;
  const shouldRefreshTimestamp =
    signatureChanged || now - existing.updatedAt >= UPDATED_AT_REFRESH_THRESHOLD_MS;
  const effectiveUpdatedAt = shouldRefreshTimestamp ? now : existing.updatedAt;
  const entry: SwrCacheEntry<T> = { data, sig, updatedAt: effectiveUpdatedAt };
  setMemoryEntry(storageKey, entry);

  if (shouldRefreshTimestamp) {
    writeRawToStorage(storageKey, entry);
  }

  if (opts?.broadcast) {
    postInvalidation(scope, key);
  }

  return sig;
}

/**
 * Removes matching entries in memory and localStorage and notifies local + cross-tab listeners.
 */
export function invalidateSwrCache(
  scope: string,
  keyPrefix: string,
  opts?: { broadcast?: boolean; sourceId?: string },
): void {
  const fullPrefix = `${buildScopePrefix(scope)}${keyPrefix}`;
  removePrefixFromMemory(fullPrefix);
  removePrefixFromStorage(fullPrefix);
  notifyLocalListeners(scope, keyPrefix, opts?.sourceId);
  if (opts?.broadcast !== false) {
    postInvalidation(scope, keyPrefix);
  }
}

/**
 * Subscribes to invalidations matching `scope` and exact or prefix overlap with `keyPrefix`.
 * When both publisher and subscriber supply matching `sourceId`, self-invalidation is skipped.
 * Returns an unsubscribe callback.
 */
export function subscribeSwrInvalidation(
  scope: string,
  keyPrefix: string,
  listener: () => void,
  opts?: { sourceId?: string },
): () => void {
  const sub: InvalidationSubscription = {
    scope,
    keyPrefix,
    ...(opts?.sourceId !== undefined ? { sourceId: opts.sourceId } : {}),
    listener,
  };
  listeners.add(sub);
  // Ensure BroadcastChannel listener is attached when available.
  getBroadcastChannel();
  return () => {
    listeners.delete(sub);
  };
}

/**
 * Wipes all cached entries for a single account scope in memory and localStorage.
 * Never touches the `"public"` scope or other accounts.
 */
export function clearAccountSwrCache(accountId: string): void {
  if (!accountId || accountId === PUBLIC_SWR_SCOPE) {
    return;
  }
  const scopePrefix = buildScopePrefix(accountId);
  removePrefixFromMemory(scopePrefix);
  removePrefixFromStorage(scopePrefix);
}
