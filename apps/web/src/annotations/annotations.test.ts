import type { AnnotationRecord } from "@lector/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { AnnotationPanel } from "./AnnotationPanel.js";
import { AnnotationsReviewView } from "./AnnotationsReviewView.js";
import { SelectionPopover } from "./SelectionPopover.js";
import {
  AnnotationsApiError,
  type AnnotationsApiClient,
  createAnnotationsApiClient,
} from "./api.js";
import {
  buildAnnotationListQuery,
  performCreateAnnotation,
  performDeleteAnnotation,
  performFetchAnnotations,
  performUpdateAnnotation,
  removeTombstonedAnnotation,
  toSafeAnnotationErrorMessage,
} from "./useAnnotations.js";

const BOOK_ID_A = "44444444-4444-4444-8444-444444444444";
const BOOK_ID_B = "55555555-5555-4555-8555-555555555555";
const ANN_ID_1 = "66666666-6666-4666-8666-666666666666";
const ANN_ID_2 = "77777777-7777-4777-8777-777777777777";
const ISO_NOW = "2026-12-27T10:00:00.000Z";

function makeAnnotation(overrides: Partial<AnnotationRecord> = {}): AnnotationRecord {
  return {
    publicId: ANN_ID_1,
    bookId: BOOK_ID_A,
    type: "highlight",
    selectedText: "Where the mind is without fear",
    note: "Opening line",
    location: { kind: "txt", offset: 0, startOffset: 0, endOffset: 30 },
    color: "yellow",
    anchorState: "resolved",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    revision: 1,
    schemaVersion: 1,
    ...overrides,
  };
}

function makeMockApi(overrides: Partial<AnnotationsApiClient> = {}): AnnotationsApiClient {
  return {
    listAnnotations: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
    listBookAnnotations: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
    createAnnotation: vi.fn().mockResolvedValue(makeAnnotation()),
    updateAnnotation: vi.fn().mockResolvedValue(makeAnnotation({ revision: 2 })),
    deleteAnnotation: vi.fn().mockResolvedValue({
      deleted: true,
      publicId: ANN_ID_1,
      deletedAt: ISO_NOW,
      revision: 2,
    }),
    ...overrides,
  };
}

describe("createAnnotationsApiClient CSRF header", () => {
  it("sends X-CSRF-Token from __Host-lector_csrf cookie on createAnnotation", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: makeAnnotation(),
          meta: { requestId: "11111111-1111-4111-8111-111111111111" },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      ),
    );

    const api = createAnnotationsApiClient({
      baseUrl: "/api/v1",
      fetchFn,
      getCookie: () => "__Host-lector_csrf=secure-ann-csrf",
    });

    await api.createAnnotation({
      bookId: BOOK_ID_A,
      type: "highlight",
      selectedText: "Where the mind is without fear",
      location: { kind: "txt", offset: 0, startOffset: 0, endOffset: 30 },
      color: "yellow",
    });

    const init = fetchFn.mock.calls[0]?.[1];
    expect(new Headers(init?.headers).get("X-CSRF-Token")).toBe("secure-ann-csrf");
  });
});

describe("useAnnotations helpers (CRUD, filters, tombstones, conflicts)", () => {
  it("propagates filters to listBookAnnotations when bookId is set and listAnnotations otherwise", async () => {
    const api = makeMockApi({
      listBookAnnotations: vi.fn().mockResolvedValue({
        items: [makeAnnotation()],
        nextCursor: "cursor-2",
      }),
      listAnnotations: vi.fn().mockResolvedValue({
        items: [makeAnnotation({ publicId: ANN_ID_2, bookId: BOOK_ID_B })],
        nextCursor: null,
      }),
    });

    const bookResult = await performFetchAnnotations(
      api,
      {
        bookId: BOOK_ID_A,
        type: "highlight",
        q: "  mind  ",
        anchorState: "unresolved",
        includeDeleted: true,
        limit: 10,
      },
      "cursor-1",
    );

    expect(api.listBookAnnotations).toHaveBeenCalledWith(BOOK_ID_A, {
      type: "highlight",
      q: "mind",
      anchorState: "unresolved",
      includeDeleted: true,
      limit: 10,
      cursor: "cursor-1",
    });
    expect(bookResult.ok).toBe(true);
    if (bookResult.ok) {
      expect(bookResult.nextCursor).toBe("cursor-2");
      expect(bookResult.items).toHaveLength(1);
    }

    const crossBookResult = await performFetchAnnotations(api, {
      type: "note",
      q: "   ",
      anchorState: "reanchored",
    });
    expect(api.listAnnotations).toHaveBeenCalledWith({
      type: "note",
      anchorState: "reanchored",
    });
    expect(crossBookResult.ok).toBe(true);
  });

  it("omits empty search terms and defaults cleanly in buildAnnotationListQuery", () => {
    expect(buildAnnotationListQuery({ q: "  ", includeDeleted: false })).toEqual({});
    expect(
      buildAnnotationListQuery(
        {
          bookId: BOOK_ID_A,
          type: "bookmark",
          q: "chapter",
          anchorState: "unresolved",
          includeDeleted: true,
          limit: 25,
        },
        "abc",
      ),
    ).toEqual({
      bookId: BOOK_ID_A,
      type: "bookmark",
      q: "chapter",
      anchorState: "unresolved",
      includeDeleted: true,
      limit: 25,
      cursor: "abc",
    });
  });

  it("handles create and update CRUD actions", async () => {
    const created = makeAnnotation({ publicId: ANN_ID_2, color: "green" });
    const updated = makeAnnotation({ publicId: ANN_ID_2, note: "Edited note", revision: 2 });
    const api = makeMockApi({
      createAnnotation: vi.fn().mockResolvedValue(created),
      updateAnnotation: vi.fn().mockResolvedValue(updated),
    });

    const createRes = await performCreateAnnotation(api, {
      bookId: BOOK_ID_A,
      type: "highlight",
      selectedText: "Where the mind is without fear",
      location: { kind: "txt", offset: 0, startOffset: 0, endOffset: 30 },
      color: "green",
    });
    expect(createRes).toEqual({ ok: true, item: created });

    const updateRes = await performUpdateAnnotation(api, ANN_ID_2, {
      note: "Edited note",
      baseRevision: 1,
    });
    expect(updateRes).toEqual({ ok: true, item: updated });
    expect(api.updateAnnotation).toHaveBeenCalledWith(ANN_ID_2, {
      note: "Edited note",
      baseRevision: 1,
    });
  });

  it("removes tombstoned annotation from default list and keeps marked tombstone when includeDeleted is true", async () => {
    const item1 = makeAnnotation({ publicId: ANN_ID_1, revision: 1 });
    const item2 = makeAnnotation({ publicId: ANN_ID_2, revision: 1 });
    const api = makeMockApi({
      deleteAnnotation: vi.fn().mockResolvedValue({
        deleted: true,
        publicId: ANN_ID_1,
        deletedAt: ISO_NOW,
        revision: 2,
      }),
    });

    const delRes = await performDeleteAnnotation(api, ANN_ID_1);
    expect(delRes.ok).toBe(true);
    if (!delRes.ok) {
      throw new Error("expected ok");
    }

    const defaultList = removeTombstonedAnnotation([item1, item2], delRes.tombstone, false);
    expect(defaultList.map((i) => i.publicId)).toEqual([ANN_ID_2]);

    const withDeleted = removeTombstonedAnnotation([item1, item2], delRes.tombstone, true);
    expect(withDeleted).toHaveLength(2);
    expect(withDeleted[0]?.deletedAt).toBe(ISO_NOW);
    expect(withDeleted[0]?.revision).toBe(2);
  });

  it("maps 409 CONFLICT to a safe message without leaking server internals", async () => {
    const conflictErr = new AnnotationsApiError(409, "CONFLICT", "internal mongo rev mismatch 42");
    const msg = toSafeAnnotationErrorMessage(conflictErr);
    expect(msg).toMatch(/modified|conflict|refresh/i);
    expect(msg).not.toContain("mongo");

    const api = makeMockApi({
      updateAnnotation: vi.fn().mockRejectedValue(conflictErr),
    });
    const res = await performUpdateAnnotation(api, ANN_ID_1, { note: "x", baseRevision: 1 });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errorMessage).toBe(msg);
    }
  });
});

describe("SelectionPopover", () => {
  it("renders toolbar with 5 highlight color buttons, Add Note, Save Word, and Close actions", () => {
    const html = renderToStaticMarkup(
      createElement(SelectionPopover, {
        selectedText: "Fearless mind",
        onHighlight: () => {},
        onAddNote: () => {},
        onSaveWord: () => {},
        onDismiss: () => {},
      }),
    );

    expect(html).toContain('role="toolbar"');
    expect(html).toContain('aria-label="Selection actions"');
    for (const color of ["yellow", "green", "blue", "pink", "purple"]) {
      expect(html.toLowerCase()).toContain(`highlight ${color}`);
      expect(html).toContain(`data-color="${color}"`);
    }
    expect(html).toContain("Add Note");
    expect(html).toContain("Save Word");
    expect(html).toContain('aria-label="Dismiss selection"');
    expect(html).toContain("Close");
    expect(html).toContain("var(--popover)");
    expect(html).toContain("var(--border)");
    expect(html).not.toContain("<img");
  });
});

describe("AnnotationPanel", () => {
  it("renders aside with tonal cards, serif blockquotes, jump/edit/delete controls, and tonal unresolved badge", () => {
    const resolved = makeAnnotation({
      publicId: ANN_ID_1,
      type: "highlight",
      selectedText: "Resolved quote",
      note: "My note",
      anchorState: "resolved",
    });
    const unresolved = makeAnnotation({
      publicId: ANN_ID_2,
      type: "note",
      selectedText: "Moved quote",
      note: "Needs repair",
      anchorState: "unresolved",
    });

    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(AnnotationPanel, {
          items: [resolved, unresolved],
          loading: false,
          busy: false,
          errorMessage: "Sync warning",
          nextCursor: "next-cursor",
          onRefresh: () => {},
          onLoadMore: () => {},
          onJumpToAnchor: () => {},
          onUpdateNote: () => {},
          onDelete: () => {},
          onRepairAnchor: () => {},
        }),
      ),
    );

    expect(html).toContain("<aside");
    expect(html).toContain('aria-label="Annotations"');
    expect(html).toContain('data-selectable="true"');
    expect(html).toContain("select-text");
    expect(html).toContain('role="alert"');
    expect(html).toContain("Sync warning");
    expect(html).toContain("Resolved quote");
    expect(html).toContain("My note");
    expect(html).toContain("Unresolved — Repair");
    expect(html).toContain("var(--warning-soft)");
    expect(html).toContain("var(--warning)");
    expect(html).toContain("var(--surface-soft)");
    expect(html).toContain("var(--font-serif)");
    expect(html).toContain("Jump");
    expect(html).toContain("Edit");
    expect(html).toContain("Delete");
    expect(html).toContain("Load more");
    expect(html).not.toContain("<img");
  });
});

describe("AnnotationsReviewView", () => {
  it("renders cross-book filters, unresolved badge, load-more button, and edit/delete controls", () => {
    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(AnnotationsReviewView, {
          books: [
            { publicId: BOOK_ID_A, title: "Gitanjali" },
            { publicId: BOOK_ID_B, title: "Discovery of India" },
          ],
          annotations: {
            items: [
              makeAnnotation({
                publicId: ANN_ID_1,
                bookId: BOOK_ID_A,
                selectedText: "Sample highlight",
                anchorState: "unresolved",
              }),
            ],
            filters: { bookId: undefined, type: undefined, q: "", anchorState: undefined },
            nextCursor: "next-page",
            loading: false,
            loadingMore: false,
            busy: false,
            errorMessage: "Load failed",
            setFilters: () => {},
            clearError: () => {},
            load: async () => {},
            loadMore: async () => {},
            createAnnotation: async () => null,
            updateAnnotation: async () => null,
            deleteAnnotation: async () => false,
          },
          onJumpToAnchor: () => {},
          onRepairAnchor: () => {},
        }),
      ),
    );

    expect(html).toContain('aria-label="Annotations review"');
    expect(html).toContain("Annotations review");
    expect(html).toContain('id="review-filter-book"');
    expect(html).toContain('id="review-filter-type"');
    expect(html).toContain('id="review-filter-search"');
    expect(html).toContain('role="combobox"');
    expect(html).toContain('data-slot="select-trigger"');
    expect(html).not.toMatch(/<select(?![^>]*aria-hidden="true")/);
    expect(html).toContain('data-slot="checkbox"');
    expect(html).toContain('role="checkbox"');
    expect(html).toContain("Unresolved only");
    expect(html).toContain('role="alert"');
    expect(html).toContain("Load failed");
    expect(html).toContain("Gitanjali");
    expect(html).toContain("All books");
    expect(html).toContain("All types");
    expect(html).toContain("Sample highlight");
    expect(html).toContain("Unresolved — Repair");
    expect(html).toContain("var(--warning-soft)");
    expect(html).toContain("var(--surface-soft)");
    expect(html).toContain("var(--font-display)");
    expect(html).toContain("var(--font-serif)");
    expect(html).toContain("max-w-[1200px]");
    expect(html).toContain("tabular-nums");
    expect(html).toContain("Load more");
    expect(html).toContain("Jump");
    expect(html).toContain("Edit");
    expect(html).toContain("Delete");
    expect(html).not.toContain("<img");
  });

  it("renders calm empty state when there are no matching annotations", () => {
    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(AnnotationsReviewView, {
          annotations: {
            items: [],
            filters: { bookId: undefined, type: undefined, q: "", anchorState: undefined },
            nextCursor: null,
            loading: false,
            loadingMore: false,
            busy: false,
            errorMessage: null,
            setFilters: () => {},
            clearError: () => {},
            load: async () => {},
            loadMore: async () => {},
            createAnnotation: async () => null,
            updateAnnotation: async () => null,
            deleteAnnotation: async () => false,
          },
        }),
      ),
    );

    expect(html).toContain("No matching annotations.");
    expect(html).toContain('id="review-filter-book"');
    expect(html).not.toContain("Load more");
  });
});
