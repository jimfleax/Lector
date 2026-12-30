import { afterEach, describe, expect, it, vi } from "vitest";
import {
  copyQuoteCardPngToClipboard,
  downloadQuoteCardPng,
  fitQuoteLayout,
  QUOTE_CARD_THEME_LIST,
  QUOTE_CARD_THEMES,
  sanitizeQuoteCardFilename,
  wrapTextToLines,
} from "./quote-card-renderer.js";

describe("quote-card-renderer", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe("QUOTE_CARD_THEMES", () => {
    it("defines paper, sepia, and midnight palettes", () => {
      expect(Object.keys(QUOTE_CARD_THEMES)).toEqual(["paper", "sepia", "midnight"]);
      expect(QUOTE_CARD_THEME_LIST).toHaveLength(3);
      for (const theme of QUOTE_CARD_THEME_LIST) {
        expect(theme.background).toMatch(/^#[0-9a-f]{6}$/i);
        expect(theme.ink).toMatch(/^#[0-9a-f]{6}$/i);
        expect(theme.divider).toMatch(/^#[0-9a-f]{6}$/i);
        expect(theme.wordmark).toMatch(/^#[0-9a-f]{6}$/i);
      }
    });
  });

  describe("wrapTextToLines", () => {
    it("wraps words cleanly within maxWidth", () => {
      const fixedMeasure = (s: string, size: number) => s.length * size * 0.5;
      const lines = wrapTextToLines(
        "The quick brown fox jumps over the lazy dog",
        180,
        20,
        fixedMeasure,
      );
      expect(lines.length).toBeGreaterThan(1);
      for (const line of lines) {
        expect(fixedMeasure(line, 20)).toBeLessThanOrEqual(180);
      }
    });

    it("preserves explicit paragraph breaks and trims whitespace", () => {
      const lines = wrapTextToLines("  First line.\n\nSecond line.  ", 800, 24);
      expect(lines).toEqual(["First line.", "", "Second line."]);
    });

    it("breaks overly long single tokens without hanging", () => {
      const fixedMeasure = (s: string, size: number) => s.length * size * 0.5;
      const lines = wrapTextToLines("supercalifragilisticexpialidocious", 100, 20, fixedMeasure);
      expect(lines.length).toBeGreaterThan(1);
      expect(lines.join("")).toBe("supercalifragilisticexpialidocious");
    });

    it("returns empty array for blank input", () => {
      expect(wrapTextToLines("   \n  ", 400, 24)).toEqual([]);
    });
  });

  describe("fitQuoteLayout", () => {
    it("uses maxFontSize for short quotes", () => {
      const layout = fitQuoteLayout("Stay curious.", {
        maxWidth: 800,
        maxHeight: 600,
        maxFontSize: 60,
        minFontSize: 26,
      });
      expect(layout.fontSize).toBe(60);
      expect(layout.truncated).toBe(false);
      expect(layout.lines).toEqual(["Stay curious."]);
    });

    it("scales font size down for long quotes", () => {
      const longQuote = Array.from({ length: 40 }, () => "reading deepens thought").join(" ");
      const layout = fitQuoteLayout(longQuote, {
        maxWidth: 700,
        maxHeight: 500,
        maxFontSize: 60,
        minFontSize: 24,
      });
      expect(layout.fontSize).toBeLessThan(60);
    });

    it("truncates with ellipsis when quote overflows even at minFontSize", () => {
      const hugeQuote = Array.from({ length: 200 }, () => "endless passage words").join(" ");
      const layout = fitQuoteLayout(hugeQuote, {
        maxWidth: 500,
        maxHeight: 160,
        maxFontSize: 48,
        minFontSize: 24,
      });
      expect(layout.fontSize).toBe(24);
      expect(layout.truncated).toBe(true);
      expect(layout.lines[layout.lines.length - 1]?.endsWith("…")).toBe(true);
    });
  });

  describe("sanitizeQuoteCardFilename", () => {
    it("sanitizes book title into a safe lowercase png filename", () => {
      expect(
        sanitizeQuoteCardFilename({
          text: "Some quote",
          bookTitle: "The Hitchhiker's Guide: Vol. 1!",
        }),
      ).toBe("lector-the-hitchhiker-s-guide-vol-1.png");
    });

    it("falls back to quote snippet when book title is missing", () => {
      expect(sanitizeQuoteCardFilename({ text: "To be, or not to be." })).toBe(
        "lector-to-be-or-not-to-be.png",
      );
    });

    it("falls back to default name when both title and text are empty/punctuation", () => {
      expect(sanitizeQuoteCardFilename({ text: "!!! ???" })).toBe("lector-quote.png");
    });
  });

  describe("capability guards", () => {
    it("returns safe error when clipboard image write is unavailable", async () => {
      vi.stubGlobal("navigator", {});
      const result = await copyQuoteCardPngToClipboard({ text: "Hello" }, "paper");
      expect(result.ok).toBe(false);
      expect(result.error).toMatch(/not supported/i);
    });

    it("returns safe error when URL.createObjectURL is unavailable for download", async () => {
      vi.stubGlobal("URL", {});
      const result = await downloadQuoteCardPng({ text: "Hello" }, "sepia");
      expect(result.ok).toBe(false);
      expect(result.error).toMatch(/not supported/i);
    });
  });
});
