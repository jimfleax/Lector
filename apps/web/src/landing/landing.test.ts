import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LANDING_HEADLINE, LANDING_SUBTITLE, LandingHero } from "./LandingHero.js";
import { LandingPage } from "./LandingPage.js";
import { LandingPreviewSection } from "./LandingPreviewSection.js";
import {
  GITANJALI_HIGHLIGHT_LINE,
  PREVIEW_SECTION_HEADING,
  PREVIEW_SHELF_BOOKS,
  PREVIEW_VOCAB_WORDS,
} from "./preview-data.js";

describe("LandingHero", () => {
  it("renders wordmark, accessible headline, subtitle, Sign in button, and themed book renders with zero SSR fetches", () => {
    const fetchSpy = vi.fn();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy as typeof fetch;

    try {
      const html = renderToStaticMarkup(createElement(LandingHero, { isRevealed: true }));

      expect(html).toContain(">Lector<");
      expect(html).toContain(LANDING_HEADLINE);
      expect(html).toContain(LANDING_SUBTITLE);
      expect(html).toContain("<h1");
      expect(html).toContain('data-slot="button"');
      expect(html).toContain("Sign in");
      expect(html).toContain('aria-hidden="true"');
      expect(html).toContain("open-book-light-v1.webp");
      expect(html).toContain("open-book-dark-v1.webp");
      expect(html).toContain('width="1182"');
      expect(html).toContain('height="609"');
      expect(html).toContain('alt=""');
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("LandingPage and LandingPreviewSection", () => {
  it("renders hero and Section 2 preview tabs with Gitanjali excerpt and zero SSR fetches", () => {
    const fetchSpy = vi.fn();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy as typeof fetch;

    try {
      const html = renderToStaticMarkup(createElement(LandingPage, { isRevealed: true }));

      expect(html).toContain(LANDING_HEADLINE);
      expect(html).toContain(PREVIEW_SECTION_HEADING);
      expect(html).toContain('role="tablist"');
      expect(html).toContain(">Read<");
      expect(html).toContain(">Highlight<");
      expect(html).toContain(">Vocabulary<");
      expect(html).toContain(">Shelf<");
      expect(html).toContain("Where the mind is without fear");
      expect(html).toContain(GITANJALI_HIGHLIGHT_LINE);
      expect(html).toContain('role="progressbar"');
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("renders Highlight swatches, Vocabulary entries, and Shelf BookPoster/progress bars", () => {
    const highlightHtml = renderToStaticMarkup(
      createElement(LandingPreviewSection, { defaultTab: "highlight" }),
    );
    expect(highlightHtml).toContain('type="radio"');
    expect(highlightHtml).toContain("Amber highlight");
    expect(highlightHtml).toContain("Blue highlight");
    expect(highlightHtml).toContain("<mark");

    const vocabHtml = renderToStaticMarkup(
      createElement(LandingPreviewSection, { defaultTab: "vocabulary" }),
    );
    for (const word of PREVIEW_VOCAB_WORDS) {
      expect(vocabHtml).toContain(word.term);
    }

    const shelfHtml = renderToStaticMarkup(
      createElement(LandingPreviewSection, { defaultTab: "shelf" }),
    );
    for (const book of PREVIEW_SHELF_BOOKS) {
      expect(shelfHtml).toContain(book.title);
    }
    expect(shelfHtml).toContain("lector-book-poster");
    expect(shelfHtml).toContain('role="progressbar"');
  });
});
