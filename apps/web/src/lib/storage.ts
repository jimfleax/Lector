/**
 * Safe `localStorage` access and pub/sub preference store factory.
 */

export function getSafeLocalStorage(explicit?: Storage | null): Storage | null {
  if (explicit !== undefined) {
    return explicit;
  }
  try {
    if (typeof globalThis.localStorage === "undefined" || !globalThis.localStorage) {
      return null;
    }
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export interface StoredPrefsStoreOptions<T> {
  readonly storageKey: string;
  readonly defaultPrefs: T;
  readonly parse: (candidate: Record<string, unknown>) => T;
  readonly sanitize?: (prefs: T) => T;
  readonly merge?: (current: T, patch: Partial<T>) => T;
}

export interface StoredPrefsStore<T> {
  readonly storageKey: string;
  readonly defaultPrefs: T;
  read(storage?: Storage | null): T;
  write(prefs: T, storage?: Storage | null): void;
  update(patch: Partial<T>, storage?: Storage | null): T;
  subscribe(listener: (prefs: T) => void): () => void;
  /**
   * Stable snapshot reader suitable for `useSyncExternalStore`.
   * Reuses the previous object reference when the raw serialized value is unchanged.
   */
  getSnapshot(): T;
}

export function createStoredPrefsStore<T>(
  options: StoredPrefsStoreOptions<T>,
): StoredPrefsStore<T> {
  const { storageKey, defaultPrefs, parse, sanitize, merge } = options;
  const listeners = new Set<(prefs: T) => void>();
  let storageListenerAttached = false;
  let lastRaw: string | null | undefined;
  let lastSnapshot: T = defaultPrefs;

  const normalize = (value: T): T => (sanitize ? sanitize(value) : value);

  const parseRaw = (raw: string | null): T => {
    if (!raw) {
      return defaultPrefs;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return defaultPrefs;
      }
      return parse(parsed as Record<string, unknown>);
    } catch {
      return defaultPrefs;
    }
  };

  const read = (storage?: Storage | null): T => {
    const resolved = getSafeLocalStorage(storage);
    if (!resolved) {
      return defaultPrefs;
    }
    try {
      return parseRaw(resolved.getItem(storageKey));
    } catch {
      return defaultPrefs;
    }
  };

  const getSnapshot = (): T => {
    const resolved = getSafeLocalStorage();
    if (!resolved) {
      lastRaw = null;
      lastSnapshot = defaultPrefs;
      return lastSnapshot;
    }
    try {
      const raw = resolved.getItem(storageKey);
      if (raw === lastRaw) {
        return lastSnapshot;
      }
      lastRaw = raw;
      lastSnapshot = parseRaw(raw);
      return lastSnapshot;
    } catch {
      lastRaw = null;
      lastSnapshot = defaultPrefs;
      return lastSnapshot;
    }
  };

  const notifyListeners = (prefs: T): void => {
    for (const listener of [...listeners]) {
      listener(prefs);
    }
  };

  const handleStorageEvent = (event: StorageEvent): void => {
    if (event.key !== null && event.key !== storageKey) {
      return;
    }
    const resolved = getSafeLocalStorage();
    if (event.storageArea && resolved && event.storageArea !== resolved) {
      return;
    }
    const next = getSnapshot();
    notifyListeners(next);
  };

  const attachStorageListener = (): void => {
    if (
      storageListenerAttached ||
      typeof window === "undefined" ||
      typeof window.addEventListener !== "function"
    ) {
      return;
    }
    window.addEventListener("storage", handleStorageEvent);
    storageListenerAttached = true;
  };

  const detachStorageListener = (): void => {
    if (
      !storageListenerAttached ||
      typeof window === "undefined" ||
      typeof window.removeEventListener !== "function"
    ) {
      return;
    }
    window.removeEventListener("storage", handleStorageEvent);
    storageListenerAttached = false;
  };

  const write = (prefs: T, storage?: Storage | null): void => {
    const resolved = getSafeLocalStorage(storage);
    if (!resolved) {
      return;
    }
    try {
      const sanitized = normalize(prefs);
      const serialized = JSON.stringify(sanitized);
      resolved.setItem(storageKey, serialized);
      if (storage === undefined || storage === getSafeLocalStorage()) {
        lastRaw = serialized;
        lastSnapshot = sanitized;
      }
    } catch {
      // Ignore quota/private-mode storage failures cleanly.
    }
  };

  const update = (patch: Partial<T>, storage?: Storage | null): T => {
    const current = read(storage);
    const merged = merge ? merge(current, patch) : ({ ...current, ...patch } as T);
    const next = normalize(merged);
    write(next, storage);
    if (storage === undefined || storage === getSafeLocalStorage()) {
      lastSnapshot = next;
    }
    notifyListeners(next);
    return next;
  };

  const subscribe = (listener: (prefs: T) => void): (() => void) => {
    if (listeners.size === 0) {
      attachStorageListener();
    }
    listeners.add(listener);

    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      listeners.delete(listener);
      if (listeners.size === 0) {
        detachStorageListener();
      }
    };
  };

  return {
    storageKey,
    defaultPrefs,
    read,
    write,
    update,
    subscribe,
    getSnapshot,
  };
}
