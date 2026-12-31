/**
 * Shared test factories for in-memory and always-throwing `Storage` doubles.
 */

export function createMemoryStorage(initial?: Record<string, string>): Storage {
  const store = new Map<string, string>(initial ? Object.entries(initial) : undefined);
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

export function createThrowingStorage(errorMessage = "storage unavailable"): Storage {
  return {
    length: 0,
    clear() {
      throw new Error(errorMessage);
    },
    getItem() {
      throw new Error(errorMessage);
    },
    key() {
      throw new Error(errorMessage);
    },
    removeItem() {
      throw new Error(errorMessage);
    },
    setItem() {
      throw new Error(errorMessage);
    },
  };
}
