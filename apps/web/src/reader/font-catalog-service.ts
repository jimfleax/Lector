/**
 * Client-side Fontsource catalog + IndexedDB binary cache for Lector reader fonts.
 *
 * Security & privacy constraints:
 * - All network fetches use HTTPS with `credentials: "omit"`.
 * - Downloaded font binaries are strictly capped at 4 MiB (`MAX_FONT_BYTES`).
 * - Font family names are sanitized via `@lector/reader-core` `sanitizeFontFamily`
 *   before being registered via `FontFace` or persisted.
 * - Safe no-op fallbacks in SSR/Node environments without `indexedDB` or `localStorage`.
 */
import { sanitizeFontFamily } from "@lector/reader-core";

export interface FontCatalogEntry {
  readonly id: string;
  readonly family: string;
  readonly category: string;
  readonly subsets: readonly string[];
  readonly weights: readonly number[];
  readonly styles: readonly string[];
  readonly defSubset: string;
  readonly variable: boolean;
}

export interface CachedFontBinaryMeta {
  readonly key: string;
  readonly id: string;
  readonly family: string;
  readonly category: string;
  readonly weight: number;
  readonly style: string;
  readonly subset: string;
  readonly sizeBytes: number;
  readonly contentType: string;
  readonly cachedAt: number;
}

export interface SelectedFontMeta {
  readonly id: string;
  readonly family: string;
  readonly category?: string;
  readonly weight?: number;
  readonly style?: string;
  readonly subset?: string;
}

export interface DownloadFontOptions {
  readonly weight?: number;
  readonly style?: "normal" | "italic";
  readonly subset?: string;
  readonly fetchImpl?: typeof fetch;
}

export interface FetchFontCatalogOptions {
  readonly fetchImpl?: typeof fetch;
  readonly forceRefresh?: boolean;
}

interface CatalogCacheRecord {
  readonly key: string;
  readonly entries: FontCatalogEntry[];
  readonly updatedAt: number;
}

interface BinaryCacheRecord {
  readonly key: string;
  readonly blob: Blob;
  readonly meta: CachedFontBinaryMeta;
}

export const BUNDLED_DEFAULT_FONT: FontCatalogEntry = {
  id: "eb-garamond",
  family: "EB Garamond",
  category: "serif",
  subsets: ["latin", "latin-ext"],
  weights: [400, 500, 600, 700],
  styles: ["normal", "italic"],
  defSubset: "latin",
  variable: true,
};

export const FONT_CATALOG_URL = "https://api.fontsource.org/v1/fonts";
export const FONT_CATALOG_DB_NAME = "lector-fonts-v1";
export const FONT_CATALOG_DB_VERSION = 1;
export const FONT_CATALOG_STORE = "catalog";
export const FONT_BINARIES_STORE = "binaries";
export const FONT_CATALOG_CACHE_KEY = "fontsource-v1";
export const FONT_CATALOG_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_FONT_BYTES = 4 * 1024 * 1024;
export const SELECTED_FONT_STORAGE_KEY = "lector:reader-font:v1";

const SAFE_ID_RE = /^[a-z0-9-]+$/;
const ALLOWED_CONTENT_TYPES = new Set(["", "font/woff2", "application/octet-stream"]);

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined" && indexedDB !== null;
}

function openFontDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(FONT_CATALOG_DB_NAME, FONT_CATALOG_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(FONT_CATALOG_STORE)) {
          db.createObjectStore(FONT_CATALOG_STORE, { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains(FONT_BINARIES_STORE)) {
          db.createObjectStore(FONT_BINARIES_STORE, { keyPath: "key" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbGet<T>(db: IDBDatabase, storeName: string, key: string): Promise<T | null> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, "readonly");
      const store = tx.objectStore(storeName);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbPut<T>(db: IDBDatabase, storeName: string, value: T): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, "readwrite");
      const store = tx.objectStore(storeName);
      store.put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function idbGetAll<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, "readonly");
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

function idbDelete(db: IDBDatabase, storeName: string, key: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, "readwrite");
      const store = tx.objectStore(storeName);
      store.delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function normalizeCatalogEntry(raw: unknown): FontCatalogEntry | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim().toLowerCase() : "";
  const family = typeof obj.family === "string" ? sanitizeFontFamily(obj.family) : undefined;
  if (!id || !SAFE_ID_RE.test(id) || !family) {
    return null;
  }
  const category =
    typeof obj.category === "string" && obj.category.trim().length > 0
      ? obj.category.trim().toLowerCase()
      : "sans-serif";
  const subsets = Array.isArray(obj.subsets)
    ? obj.subsets.filter((s): s is string => typeof s === "string" && SAFE_ID_RE.test(s))
    : [];
  const weights = Array.isArray(obj.weights)
    ? obj.weights.filter((w): w is number => typeof w === "number" && Number.isFinite(w) && w > 0)
    : [400];
  const styles = Array.isArray(obj.styles)
    ? obj.styles.filter((s): s is string => s === "normal" || s === "italic")
    : ["normal"];
  const defSubsetRaw = typeof obj.defSubset === "string" ? obj.defSubset.trim().toLowerCase() : "";
  const defSubset = SAFE_ID_RE.test(defSubsetRaw) ? defSubsetRaw : (subsets[0] ?? "latin");

  return {
    id,
    family,
    category,
    subsets: subsets.length > 0 ? subsets : [defSubset],
    weights: weights.length > 0 ? weights : [400],
    styles: styles.length > 0 ? styles : ["normal"],
    defSubset,
    variable: Boolean(obj.variable),
  };
}

/**
 * Fetch the Fontsource catalog from `https://api.fontsource.org/v1/fonts`.
 * Uses IndexedDB cache with a 7-day TTL. Falls back to stale cache or `[]`
 * on any network or parse error (never throws).
 */
export async function fetchFontCatalog(
  options: FetchFontCatalogOptions = {},
): Promise<FontCatalogEntry[]> {
  const db = await openFontDb();
  let cached: CatalogCacheRecord | null = null;
  if (db) {
    cached = await idbGet<CatalogCacheRecord>(db, FONT_CATALOG_STORE, FONT_CATALOG_CACHE_KEY);
    if (
      !options.forceRefresh &&
      cached &&
      Array.isArray(cached.entries) &&
      cached.entries.length > 0 &&
      Date.now() - cached.updatedAt < FONT_CATALOG_TTL_MS
    ) {
      db.close();
      return cached.entries;
    }
  }

  const fetchFn = options.fetchImpl ?? (typeof fetch === "function" ? fetch : undefined);
  if (!fetchFn) {
    db?.close();
    return cached?.entries ?? [];
  }

  try {
    const response = await fetchFn(FONT_CATALOG_URL, { credentials: "omit" });
    if (!response.ok) {
      db?.close();
      return cached?.entries ?? [];
    }
    const payload = (await response.json()) as unknown;
    if (!Array.isArray(payload)) {
      db?.close();
      return cached?.entries ?? [];
    }
    const entries: FontCatalogEntry[] = [];
    for (const item of payload) {
      const normalized = normalizeCatalogEntry(item);
      if (normalized) {
        entries.push(normalized);
      }
    }
    if (db && entries.length > 0) {
      await idbPut<CatalogCacheRecord>(db, FONT_CATALOG_STORE, {
        key: FONT_CATALOG_CACHE_KEY,
        entries,
        updatedAt: Date.now(),
      });
    }
    db?.close();
    return entries;
  } catch {
    db?.close();
    return cached?.entries ?? [];
  }
}

export function resolvePreferredSubset(
  entry: Pick<FontCatalogEntry, "subsets" | "defSubset">,
  requestedSubset?: string,
): string {
  if (
    requestedSubset &&
    SAFE_ID_RE.test(requestedSubset) &&
    (entry.subsets.length === 0 || entry.subsets.includes(requestedSubset))
  ) {
    return requestedSubset;
  }
  if (entry.subsets.includes("latin")) {
    return "latin";
  }
  if (entry.defSubset && SAFE_ID_RE.test(entry.defSubset)) {
    return entry.defSubset;
  }
  return entry.subsets.find((s) => SAFE_ID_RE.test(s)) ?? "latin";
}

export function buildFontBinaryKey(
  id: string,
  weight = 400,
  style: "normal" | "italic" = "normal",
  subset = "latin",
): string {
  return `${id}:${weight}:${style}:${subset}`;
}

/**
 * Build the HTTPS jsDelivr Fontsource `.woff2` URL for a catalog entry.
 * Prefers the `"latin"` subset, falling back to `entry.defSubset`.
 */
export function buildFontWoff2Url(
  entry: Pick<FontCatalogEntry, "id" | "subsets" | "defSubset">,
  weight = 400,
  style: "normal" | "italic" = "normal",
  requestedSubset?: string,
): string {
  const safeId = entry.id.trim().toLowerCase();
  if (!SAFE_ID_RE.test(safeId)) {
    throw new Error(`Invalid font id: ${entry.id}`);
  }
  const safeWeight = Number.isInteger(weight) && weight > 0 && weight <= 1000 ? weight : 400;
  const safeStyle = style === "italic" ? "italic" : "normal";
  const safeSubset = resolvePreferredSubset(entry, requestedSubset);
  return `https://cdn.jsdelivr.net/fontsource/fonts/${safeId}@latest/${safeSubset}-${safeWeight}-${safeStyle}.woff2`;
}

function normalizeContentType(headerValue: string | null): string {
  if (!headerValue) {
    return "";
  }
  return headerValue.split(";")[0]?.trim().toLowerCase() ?? "";
}

/**
 * Download a Fontsource `.woff2` binary over HTTPS (`credentials: "omit"`),
 * validate content-type and enforce the 4 MiB maximum size limit, and store
 * it inside IndexedDB `lector-fonts-v1/binaries`.
 */
export async function downloadAndCacheFont(
  entry: FontCatalogEntry,
  options: DownloadFontOptions = {},
): Promise<{ key: string; blob: Blob; meta: CachedFontBinaryMeta }> {
  const weight = options.weight ?? (entry.weights.includes(400) ? 400 : (entry.weights[0] ?? 400));
  const style: "normal" | "italic" =
    options.style === "italic" && entry.styles.includes("italic") ? "italic" : "normal";
  const subset = resolvePreferredSubset(entry, options.subset);
  const url = buildFontWoff2Url(entry, weight, style, subset);

  const parsed = new URL(url);
  if (parsed.protocol !== "https:") {
    throw new Error("Font downloads must use HTTPS.");
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const response = await fetchFn(parsed.toString(), { credentials: "omit" });
  if (!response.ok) {
    throw new Error(`Font download failed (${response.status}).`);
  }

  const contentType = normalizeContentType(response.headers.get("content-type"));
  if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
    throw new Error(`Unsupported font content-type: ${contentType}`);
  }

  const contentLengthRaw = response.headers.get("content-length");
  if (contentLengthRaw) {
    const declaredLength = Number(contentLengthRaw);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_FONT_BYTES) {
      throw new Error(
        `Font file exceeds maximum allowed size (${declaredLength} > ${MAX_FONT_BYTES} bytes).`,
      );
    }
  }

  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > MAX_FONT_BYTES) {
    throw new Error(
      `Font file exceeds maximum allowed size (${buffer.byteLength} > ${MAX_FONT_BYTES} bytes).`,
    );
  }

  const blob = new Blob([buffer], { type: contentType || "font/woff2" });
  const key = buildFontBinaryKey(entry.id, weight, style, subset);
  const meta: CachedFontBinaryMeta = {
    key,
    id: entry.id,
    family: sanitizeFontFamily(entry.family) ?? entry.family,
    category: entry.category,
    weight,
    style,
    subset,
    sizeBytes: buffer.byteLength,
    contentType: contentType || "font/woff2",
    cachedAt: Date.now(),
  };

  const db = await openFontDb();
  if (db) {
    await idbPut<BinaryCacheRecord>(db, FONT_BINARIES_STORE, { key, blob, meta });
    db.close();
  }

  return { key, blob, meta };
}

export async function getCachedFontBlob(key: string): Promise<Blob | null> {
  const db = await openFontDb();
  if (!db) {
    return null;
  }
  const record = await idbGet<BinaryCacheRecord>(db, FONT_BINARIES_STORE, key);
  db.close();
  return record?.blob ?? null;
}

export async function listCachedFonts(): Promise<CachedFontBinaryMeta[]> {
  const db = await openFontDb();
  if (!db) {
    return [];
  }
  const records = await idbGetAll<BinaryCacheRecord>(db, FONT_BINARIES_STORE);
  db.close();
  return records
    .map((record) => record.meta)
    .filter((meta): meta is CachedFontBinaryMeta => Boolean(meta?.id && meta?.key));
}

export async function removeCachedFont(fontId: string): Promise<void> {
  const db = await openFontDb();
  if (!db) {
    return;
  }
  const records = await idbGetAll<BinaryCacheRecord>(db, FONT_BINARIES_STORE);
  const matching = records.filter(
    (record) => record.meta?.id === fontId || record.key.startsWith(`${fontId}:`),
  );
  for (const record of matching) {
    await idbDelete(db, FONT_BINARIES_STORE, record.key);
  }
  db.close();
}

/**
 * Register a cached `.woff2` `Blob` into `doc.fonts` via the CSS Font Loading API.
 * Strictly sanitizes `family` via `sanitizeFontFamily` to prevent CSS injection.
 */
export async function registerFontFaceInDocument(
  family: string,
  blob: Blob,
  doc: Document | undefined = typeof document !== "undefined" ? document : undefined,
  descriptors?: FontFaceDescriptors,
): Promise<string | null> {
  const safeFamily = sanitizeFontFamily(family);
  if (!safeFamily || !doc?.fonts || typeof FontFace === "undefined") {
    return null;
  }

  const hasObjectUrl =
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function" &&
    typeof URL.revokeObjectURL === "function";

  let objectUrl: string | null = null;
  try {
    let source: string | ArrayBuffer;
    if (hasObjectUrl) {
      objectUrl = URL.createObjectURL(blob);
      source = `url(${objectUrl})`;
    } else {
      source = await blob.arrayBuffer();
    }
    const face = new FontFace(safeFamily, source, descriptors);
    const loaded = await face.load();
    doc.fonts.add(loaded);
    return safeFamily;
  } catch (error) {
    console.warn(`Failed to register font face "${safeFamily}"`, error);
    return null;
  } finally {
    if (objectUrl && hasObjectUrl) {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // Ignore revoke errors on teardown.
      }
    }
  }
}

function resolveStorage(storage?: Storage): Storage | null {
  if (storage) {
    return storage;
  }
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function saveSelectedFont(meta: SelectedFontMeta | null, storage?: Storage): void {
  const target = resolveStorage(storage);
  if (!target) {
    return;
  }
  try {
    if (!meta) {
      target.removeItem(SELECTED_FONT_STORAGE_KEY);
      return;
    }
    const safeFamily = sanitizeFontFamily(meta.family);
    if (!safeFamily || !SAFE_ID_RE.test(meta.id)) {
      return;
    }
    const payload: SelectedFontMeta = {
      id: meta.id,
      family: safeFamily,
      ...(meta.category !== undefined ? { category: meta.category } : {}),
      ...(meta.weight !== undefined ? { weight: meta.weight } : {}),
      ...(meta.style !== undefined ? { style: meta.style } : {}),
      ...(meta.subset !== undefined ? { subset: meta.subset } : {}),
    };
    target.setItem(SELECTED_FONT_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or privacy mode errors.
  }
}

export function loadSelectedFont(storage?: Storage): SelectedFontMeta | null {
  const target = resolveStorage(storage);
  if (!target) {
    return null;
  }
  try {
    const raw = target.getItem(SELECTED_FONT_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    const obj = parsed as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.trim().toLowerCase() : "";
    const family = typeof obj.family === "string" ? sanitizeFontFamily(obj.family) : undefined;
    if (!id || !SAFE_ID_RE.test(id) || !family) {
      return null;
    }
    return {
      id,
      family,
      ...(typeof obj.category === "string" ? { category: obj.category } : {}),
      ...(typeof obj.weight === "number" ? { weight: obj.weight } : {}),
      ...(obj.style === "italic" || obj.style === "normal" ? { style: obj.style } : {}),
      ...(typeof obj.subset === "string" ? { subset: obj.subset } : {}),
    };
  } catch {
    return null;
  }
}
