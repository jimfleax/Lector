import type { AnnotationRecord, BookRecord } from "@lector/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ContextMenuProvider } from "./components/ui/context-menu.js";
import { HomeView } from "./home/HomeView.js";
import type { LibraryApiClient } from "./library/api.js";
import { createSessionFileStore } from "./library/session-file-store.js";
import { ReaderShell } from "./reader/ReaderShell.js";
import {
  EMPTY_CAPABILITIES,
  type UseReaderControllerResult,
  deriveControlVisibility,
} from "./reader/useReaderController.js";

const BOOK_ID = "44444444-4444-4444-8444-444444444444";
const ISO_NOW = "2026-12-30T10:00:00.000Z";

function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
  return {
    publicId: BOOK_ID,
    title: "Discovery of India",
    authors: ["Jawaharlal Nehru"],
    format: "epub",
    sources: [{ kind: "web_upload", importedAt: ISO_NOW }],
    status: "reading",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    ...overrides,
  };
}

function makeHighlight(index: number): AnnotationRecord {
  return {
    publicId: `55555555-5555-4555-8555-55555555550${index}`,
    bookId: BOOK_ID,
    type: "highlight",
    color: "yellow",
    selectedText: `Memorable passage number ${index} from the book.`,
    location: { kind: "epub", progression: 0.1 * (index + 1) },
    anchorState: "resolved",
    schemaVersion: 1,
    revision: 1,
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
  };
}

function makeController(
  overrides: Partial<UseReaderControllerResult> = {},
): UseReaderControllerResult {
  const caps = { ...EMPTY_CAPABILITIES, textSelection: true, fontAdjustment: true, toc: true };
  return {
    status: "ready",
    missingFile: false,
    downloadProgress: null,
    capabilities: caps,
    controls: deriveControlVisibility(caps),
    locator: {
      format: "epub",
      engine: "epub",
      progression: 0.25,
      native: { kind: "epub", progression: 0.25 },
    },
    progress: 0.25,
    toc: [
      {
        id: "ch1",
        label: "Chapter One",
        anchor: { format: "epub", version: 1, payload: { kind: "epub", progression: 0 } },
      },
      {
        id: "ch2",
        label: "Chapter Two",
        anchor: { format: "epub", version: 1, payload: { kind: "epub", progression: 0.5 } },
      },
    ],
    selection: null,
    presentation: {},
    zoom: { mode: "fit-width" },
    errorMessage: null,
    mountRef: () => {},
    open: async () => {},
    close: async () => {},
    cancelDownload: () => {},
    reselectFile: async () => {},
    goTo: async () => {},
    applyPresentation: async () => {},
    setZoom: async () => {},
    stepPage: async () => {},
    clearSelection: () => {},
    applyDecorations: async () => {},
    ...overrides,
  };
}

const NOOP_LIBRARY_API = {
  listBooks: vi.fn(),
  getBook: vi.fn(),
  importBook: vi.fn(),
  deleteBook: vi.fn(),
  updateBookStatus: vi.fn(),
  updateBookPreferences: vi.fn(),
  getProgress: vi.fn(),
  upsertProgress: vi.fn(),
} as unknown as LibraryApiClient;

describe("reading features end-to-end wiring", () => {
  it("renders CloudSyncConflictBanner when controller reports a cloud-sync conflict", () => {
    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(ReaderShell, {
          book: makeBook(),
          api: NOOP_LIBRARY_API,
          fileStore: createSessionFileStore(),
          onBack: () => {},
          controller: makeController({
            cloudSyncConflict: {
              local: { progress: 0.25 },
              cloud: { progress: 0.62, label: "62%" },
              delta: 0.37,
              direction: "ahead",
            },
          }),
        }),
      ),
    );

    expect(html).toContain('data-slot="cloud-sync-conflict-banner"');
    expect(html).toContain("Move to synced");
    expect(html).toContain("Stay here");
  });

  it("renders FootnotePopover when controller has an activeReference", () => {
    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(ReaderShell, {
          book: makeBook(),
          api: NOOP_LIBRARY_API,
          fileStore: createSessionFileStore(),
          onBack: () => {},
          controller: makeController({
            activeReference: {
              id: "fn-4",
              label: "Note 4",
              kind: "footnote",
              snippet: "A concise historical clarification.",
              targetAnchor: {
                format: "epub",
                version: 1,
                payload: { kind: "epub", progression: 0.9 },
              },
            },
          }),
        }),
      ),
    );

    expect(html).toContain("Note 4");
    expect(html).toContain("A concise historical clarification.");
    expect(html).toContain("Go to location");
  });

  it("renders Catch-Up tab inside ReaderLookupSidebar when sidebar is open", () => {
    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(ReaderShell, {
          book: makeBook(),
          api: NOOP_LIBRARY_API,
          fileStore: createSessionFileStore(),
          onBack: () => {},
          defaultShowAnnotations: true,
          annotations: {
            items: [makeHighlight(1)],
            loading: false,
            loadingMore: false,
            busy: false,
            errorMessage: null,
            nextCursor: null,
            filters: {},
            setFilters: () => {},
            clearError: () => {},
            load: async () => {},
            loadMore: async () => {},
            createAnnotation: async () => null,
            updateAnnotation: async () => null,
            deleteAnnotation: async () => false,
          },
          controller: makeController(),
        }),
      ),
    );

    expect(html).toContain("Catch-up");
  });

  it("wires HomeView Daily Digest split layout when 3+ highlights are passed", () => {
    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(HomeView, {
          books: [makeBook()],
          highlights: [makeHighlight(1), makeHighlight(2), makeHighlight(3)],
          bookTitlesById: { [BOOK_ID]: "Discovery of India" },
          bookAuthorsById: { [BOOK_ID]: "Jawaharlal Nehru" },
          onOpenBook: () => {},
          onNavigate: () => {},
          onShareQuote: () => {},
          onOpenHighlight: () => {},
        }),
      ),
    );

    expect(html).toContain("Daily digest");
    expect(html).toContain("Discovery of India");
    expect(html).toContain("lg:grid-cols-2");
  });
});
