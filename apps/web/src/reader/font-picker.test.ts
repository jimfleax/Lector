import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { FontPickerPanel, FontPickerPopover } from "./FontPickerPopover.js";
import {
  BUNDLED_DEFAULT_FONT,
  type FontCatalogEntry,
  MAX_FONT_BYTES,
  SELECTED_FONT_STORAGE_KEY,
  buildFontWoff2Url,
  downloadAndCacheFont,
  loadSelectedFont,
  registerFontFaceInDocument,
  saveSelectedFont,
} from "./font-catalog-service.js";
import {
  RECOMMENDED_FONT_IDS,
  type UseReaderFontsResult,
  partitionReaderFonts,
} from "./useReaderFonts.js";

function makeEntry(overrides: Partial<FontCatalogEntry> = {}): FontCatalogEntry {
  return {
    id: "literata",
    family: "Literata",
    category: "serif",
    subsets: ["cyrillic", "latin", "latin-ext"],
    weights: [400, 700],
    styles: ["normal", "italic"],
    defSubset: "cyrillic",
    variable: true,
    ...overrides,
  };
}

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

function makeMockFontsState(overrides: Partial<UseReaderFontsResult> = {}): UseReaderFontsResult {
  const literata = makeEntry();
  const lexend = makeEntry({ id: "lexend", family: "Lexend", category: "sans-serif" });
  const abeezee = makeEntry({ id: "abeezee", family: "ABeeZee", category: "sans-serif" });
  return {
    catalog: [BUNDLED_DEFAULT_FONT, literata, lexend, abeezee],
    recommendedFonts: [BUNDLED_DEFAULT_FONT, literata, lexend],
    otherFonts: [abeezee],
    filteredFonts: [BUNDLED_DEFAULT_FONT, literata, lexend, abeezee],
    dyslexiaSuggestions: [lexend],
    catalogLoading: false,
    query: "",
    setQuery: vi.fn(),
    category: "all",
    setCategory: vi.fn(),
    selectedFont: BUNDLED_DEFAULT_FONT,
    previewFont: literata,
    previewLoading: false,
    previewReadyFamily: literata.family,
    cachedFontIds: new Set([BUNDLED_DEFAULT_FONT.id, literata.id]),
    offline: false,
    error: null,
    selectForPreview: vi.fn(async () => undefined),
    applyFont: vi.fn(async () => undefined),
    resetFont: vi.fn(),
    removeFont: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("font-catalog-service", () => {
  it("builds HTTPS Fontsource woff2 URLs preferring latin subset", () => {
    const entry = makeEntry();
    expect(buildFontWoff2Url(entry, 400, "normal")).toBe(
      "https://cdn.jsdelivr.net/fontsource/fonts/literata@latest/latin-400-normal.woff2",
    );
    expect(buildFontWoff2Url(entry, 700, "italic")).toBe(
      "https://cdn.jsdelivr.net/fontsource/fonts/literata@latest/latin-700-italic.woff2",
    );
  });

  it("falls back to defSubset when latin is unavailable", () => {
    const entry = makeEntry({ subsets: ["cyrillic", "greek"], defSubset: "greek" });
    expect(buildFontWoff2Url(entry)).toBe(
      "https://cdn.jsdelivr.net/fontsource/fonts/literata@latest/greek-400-normal.woff2",
    );
  });

  it("rejects font ids that fail allowlist validation", () => {
    expect(() => buildFontWoff2Url(makeEntry({ id: "../evil" }))).toThrow(/Invalid font id/);
  });

  it("rejects font binaries exceeding the 4 MiB limit via content-length", async () => {
    const fetchImpl = vi.fn(async () => {
      return new Response(new Uint8Array(16), {
        status: 200,
        headers: {
          "content-type": "font/woff2",
          "content-length": String(MAX_FONT_BYTES + 1),
        },
      });
    }) as unknown as typeof fetch;

    await expect(downloadAndCacheFont(makeEntry(), { fetchImpl })).rejects.toThrow(
      /maximum allowed size/,
    );
  });

  it("rejects font binaries exceeding the 4 MiB limit by actual byte length", async () => {
    const oversized = new Uint8Array(MAX_FONT_BYTES + 1);
    const fetchImpl = vi.fn(async () => {
      return new Response(oversized, {
        status: 200,
        headers: { "content-type": "application/octet-stream" },
      });
    }) as unknown as typeof fetch;

    await expect(downloadAndCacheFont(makeEntry(), { fetchImpl })).rejects.toThrow(
      /maximum allowed size/,
    );
  });

  it("rejects unsupported content-type responses", async () => {
    const fetchImpl = vi.fn(async () => {
      return new Response("<html>not a font</html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }) as unknown as typeof fetch;

    await expect(downloadAndCacheFont(makeEntry(), { fetchImpl })).rejects.toThrow(
      /Unsupported font content-type/,
    );
  });

  it("downloads and returns valid woff2 font bytes under 4 MiB", async () => {
    const payload = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x00, 0x01]);
    const fetchImpl = vi.fn(async (_url, init) => {
      expect(init?.credentials).toBe("omit");
      return new Response(payload, {
        status: 200,
        headers: { "content-type": "font/woff2" },
      });
    }) as unknown as typeof fetch;

    const result = await downloadAndCacheFont(makeEntry(), { fetchImpl });
    expect(result.key).toBe("literata:400:normal:latin");
    expect(result.meta.sizeBytes).toBe(payload.byteLength);
    expect(result.blob.size).toBe(payload.byteLength);
  });

  it("blocks CSS-injection font family names in registerFontFaceInDocument", async () => {
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: "font/woff2" });
    const malicious = await registerFontFaceInDocument(
      "Evil; background:url(https://attacker.invalid)",
      blob,
    );
    expect(malicious).toBeNull();
  });

  it("persists and loads selected font metadata in storage safely", () => {
    const storage = makeMemoryStorage();
    saveSelectedFont(
      { id: "literata", family: "Literata", category: "serif", weight: 400, style: "normal" },
      storage,
    );
    expect(storage.getItem(SELECTED_FONT_STORAGE_KEY)).toContain("Literata");
    expect(loadSelectedFont(storage)).toEqual({
      id: "literata",
      family: "Literata",
      category: "serif",
      weight: 400,
      style: "normal",
    });

    // Rejects unsafe family names from storage.
    storage.setItem(
      SELECTED_FONT_STORAGE_KEY,
      JSON.stringify({ id: "bad", family: "Bad';color:red" }),
    );
    expect(loadSelectedFont(storage)).toBeNull();

    saveSelectedFont(null, storage);
    expect(loadSelectedFont(storage)).toBeNull();
  });
});

describe("FontPickerPopover SSR", () => {
  it("renders closed accessible trigger with zero img tags", () => {
    const html = renderToStaticMarkup(
      createElement(FontPickerPopover, {
        currentFontFamily: "EB Garamond",
        fontsState: makeMockFontsState(),
      }),
    );
    expect(html).toContain('aria-label="Choose font"');
    expect(html).toContain('title="EB Garamond"');
    expect(html).toContain("text-[0.75rem]");
    expect(html).toContain("hidden max-w-[120px] truncate md:inline");
    expect(html).toContain("EB Garamond");
    expect(html).not.toContain("<img");
  });

  it("renders split-pane picker panel with live preview, controls, and offline banner", () => {
    const html = renderToStaticMarkup(
      createElement(FontPickerPanel, {
        fonts: makeMockFontsState({ offline: true }),
      }),
    );
    expect(html).toContain('aria-label="Search fonts"');
    expect(html).toContain('data-slot="toggle-group"');
    expect(html).toContain('role="listbox"');
    expect(html).toContain('role="status"');
    expect(html).toContain("showing fonts saved on this device");
    expect(html).toContain("It was a bright cold day in April");
    expect(html).toContain("0123456789");
    expect(html).toContain("Italic");
    expect(html).toContain("Reset default");
    expect(html).toContain("Apply &amp; Save");
    expect(html).toContain("Recommended");
    expect(html).toContain("Other fonts");
    expect(html).toContain('role="group"');
    expect(html).toContain("ABeeZee");
    expect(html.indexOf("Recommended")).toBeLessThan(html.indexOf("Literata"));
    expect(html.indexOf("Literata")).toBeLessThan(html.indexOf("Other fonts"));
    expect(html.indexOf("Other fonts")).toBeLessThan(html.indexOf("ABeeZee"));
    expect(html).toContain("Lexend");
    expect(html).not.toContain("<img");
  });

  it("hides Other fonts heading when only recommended fonts match", () => {
    const literata = makeEntry();
    const html = renderToStaticMarkup(
      createElement(FontPickerPanel, {
        fonts: makeMockFontsState({
          recommendedFonts: [literata],
          otherFonts: [],
          filteredFonts: [literata],
        }),
      }),
    );
    expect(html).toContain("Recommended");
    expect(html).not.toContain("Other fonts");
  });

  it("omits Recommended heading when only non-recommended fonts match", () => {
    const abeezee = makeEntry({ id: "abeezee", family: "ABeeZee", category: "display" });
    const html = renderToStaticMarkup(
      createElement(FontPickerPanel, {
        fonts: makeMockFontsState({
          recommendedFonts: [],
          otherFonts: [abeezee],
          filteredFonts: [abeezee],
        }),
      }),
    );
    expect(html).not.toContain("Recommended");
    expect(html).not.toContain("Other fonts");
    expect(html).toContain("ABeeZee");
  });
});

describe("partitionReaderFonts", () => {
  it("contains unique valid Fontsource ids in RECOMMENDED_FONT_IDS", () => {
    expect(new Set(RECOMMENDED_FONT_IDS).size).toBe(RECOMMENDED_FONT_IDS.length);
    for (const id of RECOMMENDED_FONT_IDS) {
      expect(id).toMatch(/^[a-z0-9-]+$/);
    }
  });

  it("keeps recommended fonts at the top in curated order even when >120 other fonts precede them", () => {
    const filler = Array.from({ length: 150 }, (_, index) =>
      makeEntry({
        id: `filler-${index}`,
        family: `Filler ${index}`,
        category: index % 2 === 0 ? "serif" : "sans-serif",
      }),
    );
    const sourceSerif = makeEntry({
      id: "source-serif-4",
      family: "Source Serif 4",
      category: "serif",
    });
    const literata = makeEntry({ id: "literata", family: "Literata", category: "serif" });
    const mono = makeEntry({
      id: "ibm-plex-mono",
      family: "IBM Plex Mono",
      category: "monospace",
    });

    const result = partitionReaderFonts([...filler, mono, sourceSerif, literata], {
      category: "all",
      query: "",
      cachedFontIds: new Set([BUNDLED_DEFAULT_FONT.id]),
    });

    expect(result.recommendedFonts.map((f) => f.id)).toEqual([
      "literata",
      "source-serif-4",
      "ibm-plex-mono",
    ]);
    expect(result.otherFonts).toHaveLength(120);
  });

  it("respects category and search query filters across both groups", () => {
    const entries = [
      makeEntry({ id: "literata", family: "Literata", category: "serif" }),
      makeEntry({ id: "lexend", family: "Lexend", category: "sans-serif" }),
      makeEntry({ id: "ibm-plex-mono", family: "IBM Plex Mono", category: "monospace" }),
      makeEntry({ id: "alpha-sans", family: "Alpha Sans", category: "sans-serif" }),
    ];

    const sansOnly = partitionReaderFonts(entries, {
      category: "sans-serif",
      query: "",
      cachedFontIds: new Set([BUNDLED_DEFAULT_FONT.id]),
    });
    expect(sansOnly.recommendedFonts.map((f) => f.id)).toEqual(["lexend"]);
    expect(sansOnly.otherFonts.map((f) => f.id)).toEqual(["alpha-sans"]);

    const queryMatch = partitionReaderFonts(entries, {
      category: "all",
      query: "lex",
      cachedFontIds: new Set([BUNDLED_DEFAULT_FONT.id]),
    });
    expect(queryMatch.recommendedFonts.map((f) => f.id)).toEqual(["lexend", "ibm-plex-mono"]);
    expect(queryMatch.otherFonts).toEqual([]);
  });
});
