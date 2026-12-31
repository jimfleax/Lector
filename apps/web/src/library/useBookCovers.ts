import type { BookRecord } from "@lector/contracts";
import type { BinaryMetaRecord } from "@lector/platform-web";
import { useCallback, useEffect, useRef, useState } from "react";
import { buildCoverLookupUrl } from "../catalog/cover-url.js";
import { extractBookCoverThumbnail } from "./cover-service.js";
import { type CoverStore, createCoverStore } from "./cover-store.js";
import type { PersistentFileStore } from "./persistent-file-store.js";
import type { SessionFileStore } from "./session-file-store.js";
import { isPersistentFileStore } from "./useBookTransfers.js";

const MAX_CONCURRENT_EXTRACTIONS = 2;

export interface UseBookCoversOptions {
  readonly accountId: string | null;
  readonly books: readonly BookRecord[];
  readonly fileStore: SessionFileStore | PersistentFileStore;
  readonly binaryMetaById?: Readonly<Record<string, BinaryMetaRecord>>;
  readonly enabled?: boolean;
  /** When true, falls back to GET /api/v1/catalog/cover-lookup for books without local cover art. */
  readonly allowRemoteLookup?: boolean;
  readonly apiBaseUrl?: string;
  readonly fetchFn?: typeof fetch;
  readonly coverStoreOverride?: CoverStore;
}

export interface UseBookCoversResult {
  readonly coversById: Readonly<Record<string, string>>;
  extractCoverForBook(book: BookRecord, file: File): Promise<void>;
  removeCover(bookId: string): Promise<void>;
  clearAllCovers(): void;
}

function revokeUrlSafe(url: string | undefined): void {
  if (url && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
    URL.revokeObjectURL(url);
  }
}

function createUrlSafe(blob: Blob): string | null {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return null;
  }
  return URL.createObjectURL(blob);
}

/**
 * Loads cached per-account cover thumbnails from IndexedDB and lazily extracts
 * missing covers from locally stored ebook files (EPUB, PDF, HTML) with bounded concurrency.
 */
export function useBookCovers({
  accountId,
  books,
  fileStore,
  binaryMetaById,
  enabled = true,
  allowRemoteLookup = false,
  apiBaseUrl,
  fetchFn,
  coverStoreOverride,
}: UseBookCoversOptions): UseBookCoversResult {
  const [internalStore, setInternalStore] = useState<CoverStore | null>(null);
  const coverStoreRef = useRef<CoverStore | null>(coverStoreOverride ?? null);
  const activeCoverStore = coverStoreOverride ?? internalStore;
  const [coversById, setCoversById] = useState<Readonly<Record<string, string>>>({});
  const objectUrlsRef = useRef<Map<string, string>>(new Map());
  const checkedFingerprintsRef = useRef<Map<string, string>>(new Map());
  const inFlightRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);

  const setCoverUrl = useCallback((bookId: string, blob: Blob) => {
    const nextUrl = createUrlSafe(blob);
    if (!nextUrl || !mountedRef.current) {
      revokeUrlSafe(nextUrl ?? undefined);
      return;
    }
    const prevUrl = objectUrlsRef.current.get(bookId);
    if (prevUrl && prevUrl !== nextUrl) {
      revokeUrlSafe(prevUrl);
    }
    objectUrlsRef.current.set(bookId, nextUrl);
    setCoversById((prev) => (prev[bookId] === nextUrl ? prev : { ...prev, [bookId]: nextUrl }));
  }, []);

  const deleteCoverUrl = useCallback((bookId: string) => {
    const prevUrl = objectUrlsRef.current.get(bookId);
    if (prevUrl) {
      revokeUrlSafe(prevUrl);
      objectUrlsRef.current.delete(bookId);
    }
    checkedFingerprintsRef.current.delete(bookId);
    setCoversById((prev) => {
      if (!(bookId in prev)) return prev;
      const next = { ...prev };
      delete next[bookId];
      return next;
    });
  }, []);

  // Create/close owned CoverStore per mount/account lifecycle so React StrictMode
  // double-mounts never reuse a permanently closed IndexedDB handle, and never
  // close an externally supplied `coverStoreOverride`.
  useEffect(() => {
    mountedRef.current = true;
    const ownsStore = coverStoreOverride === undefined;
    const store = coverStoreOverride ?? createCoverStore(accountId);
    coverStoreRef.current = store;
    if (ownsStore) {
      setInternalStore(store);
    }
    setCoversById({});
    checkedFingerprintsRef.current.clear();
    inFlightRef.current.clear();

    return () => {
      mountedRef.current = false;
      for (const url of objectUrlsRef.current.values()) {
        revokeUrlSafe(url);
      }
      objectUrlsRef.current.clear();
      if (coverStoreRef.current === store) {
        coverStoreRef.current = null;
      }
      if (ownsStore) {
        store.close();
      }
    };
  }, [accountId, coverStoreOverride]);

  const lookupRemoteAndCache = useCallback(
    async (book: BookRecord): Promise<void> => {
      const store = coverStoreRef.current;
      if (!store || inFlightRef.current.has(book.publicId)) {
        return;
      }
      const lookupUrl = buildCoverLookupUrl(book, apiBaseUrl);
      if (!lookupUrl) {
        return;
      }
      const fetchImpl = fetchFn ?? (typeof fetch === "function" ? fetch : undefined);
      if (!fetchImpl) {
        return;
      }
      const key = `${book.publicId}:${book.contentFingerprint ?? ""}`;
      inFlightRef.current.add(book.publicId);
      try {
        const response = await fetchImpl(lookupUrl, {
          method: "GET",
          credentials: "include",
        });
        const nowIso = new Date().toISOString();
        if (response.status === 204 || response.status === 404) {
          await store.put({
            publicId: book.publicId,
            status: "none",
            source: "remote",
            ...(book.contentFingerprint !== undefined
              ? { fingerprint: book.contentFingerprint }
              : {}),
            updatedAt: nowIso,
          });
          checkedFingerprintsRef.current.set(book.publicId, key);
          return;
        }
        if (!response.ok) {
          return;
        }
        const blob = await response.blob();
        if (!blob || blob.size === 0 || !blob.type.startsWith("image/")) {
          return;
        }
        await store.put({
          publicId: book.publicId,
          status: "ok",
          source: "remote",
          blob,
          mimeType: blob.type,
          ...(book.contentFingerprint !== undefined
            ? { fingerprint: book.contentFingerprint }
            : {}),
          updatedAt: nowIso,
        });
        checkedFingerprintsRef.current.set(book.publicId, key);
        setCoverUrl(book.publicId, blob);
      } catch {
        // Transient network/offline errors are not cached as negative so lookup retries later.
      } finally {
        inFlightRef.current.delete(book.publicId);
      }
    },
    [apiBaseUrl, fetchFn, setCoverUrl],
  );

  const extractAndCache = useCallback(
    async (book: BookRecord, file: File): Promise<void> => {
      const store = coverStoreRef.current;
      if (!store || book.format === "txt") {
        return;
      }
      const key = `${book.publicId}:${book.contentFingerprint ?? ""}`;
      if (inFlightRef.current.has(book.publicId)) {
        return;
      }
      inFlightRef.current.add(book.publicId);
      let shouldFallbackRemote = false;
      try {
        const blob = await extractBookCoverThumbnail(book.format, file);
        const nowIso = new Date().toISOString();
        if (blob) {
          await store.put({
            publicId: book.publicId,
            status: "ok",
            source: "local",
            blob,
            mimeType: blob.type || "image/webp",
            ...(book.contentFingerprint !== undefined
              ? { fingerprint: book.contentFingerprint }
              : {}),
            updatedAt: nowIso,
          });
          setCoverUrl(book.publicId, blob);
          checkedFingerprintsRef.current.set(book.publicId, key);
        } else if (allowRemoteLookup) {
          shouldFallbackRemote = true;
        } else {
          await store.put({
            publicId: book.publicId,
            status: "none",
            source: "local",
            ...(book.contentFingerprint !== undefined
              ? { fingerprint: book.contentFingerprint }
              : {}),
            updatedAt: nowIso,
          });
          checkedFingerprintsRef.current.set(book.publicId, key);
        }
      } finally {
        inFlightRef.current.delete(book.publicId);
      }
      if (shouldFallbackRemote) {
        await lookupRemoteAndCache(book);
      }
    },
    [allowRemoteLookup, lookupRemoteAndCache, setCoverUrl],
  );

  // Lazy load cached covers & extract missing ones for locally available books,
  // falling back to remote Open Library lookup for TXT/Drive-only/coverless books.
  useEffect(() => {
    if (!enabled || !activeCoverStore || books.length === 0) {
      return;
    }

    let cancelled = false;
    const queue: Array<{ readonly book: BookRecord; readonly mode: "local" | "remote" }> = [];
    let running = 0;

    const drainQueue = () => {
      while (!cancelled && running < MAX_CONCURRENT_EXTRACTIONS && queue.length > 0) {
        const item = queue.shift();
        if (!item) break;
        running += 1;
        void (async () => {
          try {
            if (item.mode === "remote") {
              await lookupRemoteAndCache(item.book);
              return;
            }
            let file: File | undefined = fileStore.get(item.book.publicId);
            if (!file && isPersistentFileStore(fileStore)) {
              file = await fileStore
                .getFileAsync(item.book.publicId, { cacheInMemory: false })
                .catch(() => undefined);
            }
            if (!file || cancelled) {
              if (!cancelled && allowRemoteLookup) {
                await lookupRemoteAndCache(item.book);
              }
              return;
            }
            await extractAndCache(item.book, file);
          } finally {
            running -= 1;
            drainQueue();
          }
        })();
      }
    };

    void (async () => {
      for (const book of books) {
        if (cancelled) return;

        const key = `${book.publicId}:${book.contentFingerprint ?? ""}`;
        const localAvailable =
          book.format !== "txt" &&
          (fileStore.has(book.publicId) ||
            binaryMetaById?.[book.publicId]?.status === "downloaded");

        // Already resolved for this fingerprint in the current session.
        if (checkedFingerprintsRef.current.get(book.publicId) === key) {
          continue;
        }

        const cached = await activeCoverStore.get(book.publicId);
        if (cancelled) return;

        const fingerprintMatches =
          cached !== null &&
          (cached.fingerprint === undefined ||
            book.contentFingerprint === undefined ||
            cached.fingerprint === book.contentFingerprint);

        if (cached?.status === "ok" && cached.blob && fingerprintMatches) {
          checkedFingerprintsRef.current.set(book.publicId, key);
          setCoverUrl(book.publicId, cached.blob);
          continue;
        }

        if (cached?.status === "none" && fingerprintMatches) {
          // Allow one-time remote lookup upgrade for prior local-only "none" entries.
          if (cached.source === "remote" || !allowRemoteLookup) {
            checkedFingerprintsRef.current.set(book.publicId, key);
            continue;
          }
        }

        if (inFlightRef.current.has(book.publicId)) {
          continue;
        }

        if (localAvailable && cached?.status !== "none") {
          queue.push({ book, mode: "local" });
        } else if (allowRemoteLookup) {
          queue.push({ book, mode: "remote" });
        }
      }
      drainQueue();
    })();

    return () => {
      cancelled = true;
    };
  }, [
    activeCoverStore,
    allowRemoteLookup,
    binaryMetaById,
    books,
    enabled,
    extractAndCache,
    fileStore,
    lookupRemoteAndCache,
    setCoverUrl,
  ]);

  const removeCover = useCallback(
    async (bookId: string): Promise<void> => {
      deleteCoverUrl(bookId);
      await coverStoreRef.current?.delete(bookId);
    },
    [deleteCoverUrl],
  );

  const clearAllCovers = useCallback(() => {
    for (const url of objectUrlsRef.current.values()) {
      revokeUrlSafe(url);
    }
    objectUrlsRef.current.clear();
    checkedFingerprintsRef.current.clear();
    setCoversById({});
    void coverStoreRef.current?.deleteDatabase();
  }, []);

  return {
    coversById,
    extractCoverForBook: extractAndCache,
    removeCover,
    clearAllCovers,
  };
}
