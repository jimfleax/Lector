import { sanitizeFontFamily } from "@lector/reader-core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BUNDLED_DEFAULT_FONT,
  type CachedFontBinaryMeta,
  type FontCatalogEntry,
  type SelectedFontMeta,
  buildFontBinaryKey,
  downloadAndCacheFont,
  fetchFontCatalog,
  getCachedFontBlob,
  listCachedFonts,
  loadSelectedFont,
  registerFontFaceInDocument,
  removeCachedFont,
  resolvePreferredSubset,
  saveSelectedFont,
} from "./font-catalog-service.js";

export type FontCategoryFilter =
  "all" | "serif" | "sans-serif" | "display" | "handwriting" | "monospace" | "downloaded";

export const DYSLEXIA_FRIENDLY_FONT_IDS = new Set([
  "lexend",
  "atkinson-hyperlegible",
  "atkinson-hyperlegible-next",
  "opendyslexic",
]);

const MAX_VISIBLE_FONTS = 120;

export interface UseReaderFontsOptions {
  readonly onApplyFont?: (family: string | undefined) => void;
}

export interface UseReaderFontsResult {
  readonly catalog: readonly FontCatalogEntry[];
  readonly filteredFonts: readonly FontCatalogEntry[];
  readonly dyslexiaSuggestions: readonly FontCatalogEntry[];
  readonly catalogLoading: boolean;
  readonly query: string;
  readonly setQuery: (query: string) => void;
  readonly category: FontCategoryFilter;
  readonly setCategory: (category: FontCategoryFilter) => void;
  readonly selectedFont: SelectedFontMeta;
  readonly previewFont: FontCatalogEntry;
  readonly previewLoading: boolean;
  readonly previewReadyFamily: string;
  readonly cachedFontIds: ReadonlySet<string>;
  readonly offline: boolean;
  readonly error: string | null;
  readonly selectForPreview: (entry: FontCatalogEntry) => Promise<void>;
  readonly applyFont: (entry: FontCatalogEntry) => Promise<void>;
  readonly resetFont: () => void;
  readonly removeFont: (fontId: string) => Promise<void>;
}

function getInitialOfflineState(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.onLine !== "boolean") {
    return false;
  }
  return !navigator.onLine;
}

function toCatalogEntry(
  meta: SelectedFontMeta | CachedFontBinaryMeta,
  fallback?: FontCatalogEntry,
): FontCatalogEntry {
  if (fallback) {
    return fallback;
  }
  return {
    id: meta.id,
    family: meta.family,
    category: meta.category ?? "serif",
    subsets: ["latin"],
    weights: [400],
    styles: ["normal"],
    defSubset: "latin",
    variable: false,
  };
}

export function useReaderFonts(options: UseReaderFontsOptions = {}): UseReaderFontsResult {
  const onApplyFontRef = useRef(options.onApplyFont);
  onApplyFontRef.current = options.onApplyFont;

  const [catalog, setCatalog] = useState<FontCatalogEntry[]>([BUNDLED_DEFAULT_FONT]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [cachedMeta, setCachedMeta] = useState<CachedFontBinaryMeta[]>([]);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [category, setCategory] = useState<FontCategoryFilter>("all");
  const [selectedFont, setSelectedFont] = useState<SelectedFontMeta>(BUNDLED_DEFAULT_FONT);
  const [previewFont, setPreviewFont] = useState<FontCatalogEntry>(BUNDLED_DEFAULT_FONT);
  const [previewReadyFamily, setPreviewReadyFamily] = useState<string>(BUNDLED_DEFAULT_FONT.family);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [offline, setOffline] = useState<boolean>(getInitialOfflineState);
  const [error, setError] = useState<string | null>(null);

  const previewRequestRef = useRef(0);

  // Debounce search query for smooth filtering across the full Fontsource catalog.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim().toLowerCase()), 120);
    return () => clearTimeout(timer);
  }, [query]);

  // Track browser online/offline transitions.
  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const handleOnline = () => setOffline(false);
    const handleOffline = () => setOffline(true);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const refreshCachedMeta = useCallback(async () => {
    const meta = await listCachedFonts();
    setCachedMeta(meta);
    return meta;
  }, []);

  const registeredFontsRef = useRef<Map<string, Promise<string | null>>>(new Map());

  // Load persisted font + cached binaries + catalog on mount.
  useEffect(() => {
    let active = true;

    async function hydrate() {
      setCatalogLoading(true);
      const cachedList = await listCachedFonts();
      if (!active) {
        return;
      }
      setCachedMeta(cachedList);

      const persisted = loadSelectedFont();
      if (persisted && persisted.id !== BUNDLED_DEFAULT_FONT.id) {
        const subset = persisted.subset ?? "latin";
        const weight = persisted.weight ?? 400;
        const style = persisted.style === "italic" ? "italic" : "normal";
        const key = buildFontBinaryKey(persisted.id, weight, style, subset);
        const blob = await getCachedFontBlob(key);
        if (active && blob) {
          const faceKey = `${persisted.family.toLowerCase()}|${weight}|${style}`;
          const normalizedFamily = persisted.family.replace(/^["']|["']$/g, "").toLowerCase();
          const targetWeight = String(weight);
          let alreadyLoaded = false;
          if (typeof document !== "undefined" && document.fonts) {
            for (const face of document.fonts) {
              const faceFamily = face.family.replace(/^["']|["']$/g, "").toLowerCase();
              if (
                face.status === "loaded" &&
                faceFamily === normalizedFamily &&
                face.weight === targetWeight &&
                face.style === style
              ) {
                alreadyLoaded = true;
                break;
              }
            }
          }
          let loadPromise = registeredFontsRef.current.get(faceKey);
          if (!loadPromise) {
            loadPromise = alreadyLoaded
              ? Promise.resolve(persisted.family)
              : registerFontFaceInDocument(persisted.family, blob, document, {
                  weight: targetWeight,
                  style,
                }).then((family) => {
                  if (!family) {
                    registeredFontsRef.current.delete(faceKey);
                  }
                  return family;
                });
            registeredFontsRef.current.set(faceKey, loadPromise);
          }
          const loadedFamily = await loadPromise;
          if (active && loadedFamily) {
            setSelectedFont(persisted);
            setPreviewFont(toCatalogEntry(persisted));
            setPreviewReadyFamily(loadedFamily);
            onApplyFontRef.current?.(loadedFamily);
          }
        }
      }

      const entries = await fetchFontCatalog();
      if (!active) {
        return;
      }
      const hasDefault = entries.some((entry) => entry.id === BUNDLED_DEFAULT_FONT.id);
      setCatalog(hasDefault ? entries : [BUNDLED_DEFAULT_FONT, ...entries]);
      setCatalogLoading(false);
    }

    void hydrate();
    return () => {
      active = false;
    };
  }, []);

  const cachedFontIds = useMemo(() => {
    const ids = new Set<string>([BUNDLED_DEFAULT_FONT.id]);
    for (const item of cachedMeta) {
      ids.add(item.id);
    }
    return ids;
  }, [cachedMeta]);

  const ensureFontLoaded = useCallback(
    async (entry: FontCatalogEntry): Promise<string | null> => {
      if (entry.id === BUNDLED_DEFAULT_FONT.id) {
        return BUNDLED_DEFAULT_FONT.family;
      }
      const safeFamily = sanitizeFontFamily(entry.family);
      if (!safeFamily) {
        setError("Font name is not permitted.");
        return null;
      }
      const weight = entry.weights.includes(400) ? 400 : (entry.weights[0] ?? 400);
      const style: "normal" | "italic" = "normal";
      const subset = resolvePreferredSubset(entry);
      const key = buildFontBinaryKey(entry.id, weight, style, subset);

      const existingBlob = await getCachedFontBlob(key);
      if (existingBlob) {
        const registered = await registerFontFaceInDocument(safeFamily, existingBlob, document, {
          weight: String(weight),
          style,
        });
        return registered;
      }

      if (offline) {
        setError("Offline: only saved fonts can be loaded right now.");
        return null;
      }

      const downloaded = await downloadAndCacheFont(entry, { weight, style, subset });
      await refreshCachedMeta();
      const registered = await registerFontFaceInDocument(safeFamily, downloaded.blob, document, {
        weight: String(weight),
        style,
      });
      return registered;
    },
    [offline, refreshCachedMeta],
  );

  const selectForPreview = useCallback(
    async (entry: FontCatalogEntry) => {
      const requestId = ++previewRequestRef.current;
      setError(null);
      setPreviewFont(entry);

      if (entry.id === BUNDLED_DEFAULT_FONT.id) {
        setPreviewReadyFamily(BUNDLED_DEFAULT_FONT.family);
        setPreviewLoading(false);
        return;
      }

      setPreviewLoading(true);
      try {
        const family = await ensureFontLoaded(entry);
        if (previewRequestRef.current !== requestId) {
          return;
        }
        if (family) {
          setPreviewReadyFamily(family);
        }
      } catch (err) {
        if (previewRequestRef.current === requestId) {
          setError(err instanceof Error ? err.message : "Could not load font preview.");
        }
      } finally {
        if (previewRequestRef.current === requestId) {
          setPreviewLoading(false);
        }
      }
    },
    [ensureFontLoaded],
  );

  const applyFont = useCallback(
    async (entry: FontCatalogEntry) => {
      setError(null);
      if (entry.id === BUNDLED_DEFAULT_FONT.id) {
        saveSelectedFont(null);
        setSelectedFont(BUNDLED_DEFAULT_FONT);
        setPreviewFont(BUNDLED_DEFAULT_FONT);
        setPreviewReadyFamily(BUNDLED_DEFAULT_FONT.family);
        onApplyFontRef.current?.(BUNDLED_DEFAULT_FONT.family);
        return;
      }

      setPreviewLoading(true);
      try {
        const family = await ensureFontLoaded(entry);
        if (!family) {
          return;
        }
        const subset = resolvePreferredSubset(entry);
        const weight = entry.weights.includes(400) ? 400 : (entry.weights[0] ?? 400);
        const meta: SelectedFontMeta = {
          id: entry.id,
          family,
          category: entry.category,
          weight,
          style: "normal",
          subset,
        };
        saveSelectedFont(meta);
        setSelectedFont(meta);
        setPreviewFont(entry);
        setPreviewReadyFamily(family);
        onApplyFontRef.current?.(family);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not save selected font.");
      } finally {
        setPreviewLoading(false);
      }
    },
    [ensureFontLoaded],
  );

  const resetFont = useCallback(() => {
    setError(null);
    saveSelectedFont(null);
    setSelectedFont(BUNDLED_DEFAULT_FONT);
    setPreviewFont(BUNDLED_DEFAULT_FONT);
    setPreviewReadyFamily(BUNDLED_DEFAULT_FONT.family);
    onApplyFontRef.current?.(BUNDLED_DEFAULT_FONT.family);
  }, []);

  const removeFont = useCallback(
    async (fontId: string) => {
      if (fontId === BUNDLED_DEFAULT_FONT.id) {
        return;
      }
      await removeCachedFont(fontId);
      await refreshCachedMeta();
      if (selectedFont.id === fontId) {
        resetFont();
      }
    },
    [refreshCachedMeta, resetFont, selectedFont.id],
  );

  const dyslexiaSuggestions = useMemo(() => {
    return catalog.filter((entry) => DYSLEXIA_FRIENDLY_FONT_IDS.has(entry.id)).slice(0, 3);
  }, [catalog]);

  const filteredFonts = useMemo(() => {
    const merged: FontCatalogEntry[] = [];
    const seen = new Set<string>();

    for (const entry of catalog) {
      if (!seen.has(entry.id)) {
        seen.add(entry.id);
        merged.push(entry);
      }
    }
    for (const meta of cachedMeta) {
      if (!seen.has(meta.id)) {
        seen.add(meta.id);
        merged.push(toCatalogEntry(meta));
      }
    }

    return merged
      .filter((entry) => {
        if (category === "downloaded" && !cachedFontIds.has(entry.id)) {
          return false;
        }
        if (category !== "all" && category !== "downloaded" && entry.category !== category) {
          return false;
        }
        if (debouncedQuery.length > 0) {
          const hay = `${entry.family} ${entry.category}`.toLowerCase();
          return hay.includes(debouncedQuery);
        }
        return true;
      })
      .slice(0, MAX_VISIBLE_FONTS);
  }, [cachedFontIds, cachedMeta, catalog, category, debouncedQuery]);

  return {
    catalog,
    filteredFonts,
    dyslexiaSuggestions,
    catalogLoading,
    query,
    setQuery,
    category,
    setCategory,
    selectedFont,
    previewFont,
    previewLoading,
    previewReadyFamily,
    cachedFontIds,
    offline,
    error,
    selectForPreview,
    applyFont,
    resetFont,
    removeFont,
  };
}
