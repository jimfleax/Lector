import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LANDING_HEADLINE, LANDING_SUBTITLE, LandingHero } from "./LandingHero.js";
import { LandingPage } from "./LandingPage.js";
import { LandingFormatsSection } from "./LandingFormatsSection.js";
import { LandingAiSection } from "./LandingAiSection.js";
import { LandingLibrarySection } from "./LandingLibrarySection.js";
import { LandingPortabilitySection } from "./LandingPortabilitySection.js";
import { LandingClosingSection } from "./LandingClosingSection.js";
import { LandingOwnershipSection } from "./LandingOwnershipSection.js";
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
      expect(html).toContain("Open your library");
      expect(html).toContain('href="#preview"');
      expect(html).toContain("See how it works");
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
      expect(html).toContain('class="landing-scroll-progress"');
      expect(html).toContain(PREVIEW_SECTION_HEADING);
      expect(html).toContain('role="tablist"');
      expect(html).toContain(">Read<");
      expect(html).toContain(">Highlight<");
      expect(html).toContain(">Vocabulary<");
      expect(html).toContain(">Shelf<");
      expect(html).toContain("Where the mind is without fear");
      expect(html).toContain(GITANJALI_HIGHLIGHT_LINE);
      expect(html).toContain('role="progressbar"');
      expect(html).toContain("One calm desk, built for each format.");
      expect(html).toContain("The Art of Noticing");
      expect(html).toContain("DRM-protected files and scanned-PDF OCR");
    expect(html).toContain("Your books live with you, not on our servers.");
    expect(html).toContain("My Drive / Lector / Books /");
    expect(html).toContain("Reading data stays in sync");
    expect(html).toContain("Clear the book copy. Keep the annotation.");
    expect(html).toContain("Help when you ask. Stay in control.");
    expect(html).toContain("Nothing is sent by default");
    expect(html).toContain("Provider terms stay visible");
    expect(html).toContain("Reading comes first");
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

  it("renders honest EPUB/PDF previews with shared tools and format boundaries", () => {
    const html = renderToStaticMarkup(createElement(LandingFormatsSection));

    expect(html).toContain('role="img" aria-label="EPUB reader preview for The Art of Noticing on Warm Paper"');
    expect(html).toContain('aria-label="Reader surfaces"');
    expect(html).toContain(">EPUB<");
    expect(html).toContain(">PDF<");
    expect(html).toContain(">TXT<");
    expect(html).toContain(">HTML<");
    expect(html).toContain('data-slot="reader-top-bar"');
    expect(html).toContain('data-slot="reader-bottom-bar"');
    expect(html).toContain("Warm Paper");
    expect(html).toContain("DRM-free DOCX, RTF, FB2, MOBI, and AZW3");
  });

  it("renders the ownership section as three plain-language columns", () => {
    const html = renderToStaticMarkup(createElement(LandingOwnershipSection));

    expect(html).toContain("Your Google Drive, strictly scoped");
    expect(html).toContain("Truly offline-first");
    expect(html).toContain("Notes outlive local copies");
    expect(html).toContain("Only selected files are available to Lector");
    expect(html).toContain("Reconnect later to sync changes automatically.");
  });

  it("renders the contextual AI preview with grounded actions and consent boundaries", () => {
    const html = renderToStaticMarkup(createElement(LandingAiSection));

    expect(html).toContain('aria-label="Selection actions"');
    expect(html).toContain("Define");
    expect(html).toContain("Static example");
    expect(html).toContain("Review the exact context");
  });

  it("renders the reader-first library ecosystem section", () => {
    const html = renderToStaticMarkup(createElement(LandingLibrarySection));

    expect(html).toContain("Built for readers, not algorithms.");
    expect(html).toContain("Flexible organization");
    expect(html).toContain("Honest reading statistics");
    expect(html).toContain("Calm discovery &amp; private reviews");
    expect(html).toContain("One book, multiple collections");
    expect(html).toContain("42 min average");
    expect(html).toContain("Private to you");
  });

  it("renders portability guarantees and the web-first roadmap", () => {
    const html = renderToStaticMarkup(createElement(LandingPortabilitySection));

    expect(html).toContain("No lock-in. Treated like real data from day one.");
    expect(html).toContain("Export &amp; exit on your terms");
    expect(html).toContain("lector-export.zip");
    expect(html).toContain("Markdown + HTML");
    expect(html).toContain("records.json");
    expect(html).toContain("Daily automated backups");
    expect(html).toContain("Web first, Desktop next");
    expect(html).toContain("Windows · macOS · Linux");
  });

  it("renders the practical FAQ, closing CTA, and minimal footer", () => {
    const html = renderToStaticMarkup(createElement(LandingClosingSection));

    expect(html).toContain("Does Lector read my whole Google Drive?");
    expect(html).toContain("Can I import DRM-protected Kindle books?");
    expect(html).toContain("Is Lector free, and why might AI occasionally be unavailable?");
    expect(html).toContain("Can I join Lector today?");
    expect(html).toContain("What happens to my notes if I leave?");
    expect(html).toContain("Open a book. Leave the noise outside.");
    expect(html).toContain("Continue with Google");
    expect(html).toContain("Free to start · Your library, your data");
    expect(html).toContain("Privacy Policy");
    expect(html).toContain("Terms of Service");
    expect(html).toContain("Supported Formats");
    expect(html).toContain("Feedback / Contact");
  });
});
