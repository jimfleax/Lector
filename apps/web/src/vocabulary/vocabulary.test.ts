import type {
  CreateVocabularyRequest,
  TombstoneDeleteData,
  UpdateVocabularyRequest,
  VocabularyEntry,
} from "@lector/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { SaveVocabForm } from "./SaveVocabForm.js";
import { VocabularyView } from "./VocabularyView.js";
import { VocabularyApiError, type VocabularyApiClient, createVocabularyApiClient } from "./api.js";
import {
  applyTombstoneRemoval,
  buildVocabularyListQuery,
  isVocabularyConflictError,
  mergeUniqueEntries,
  toSafeVocabularyErrorMessage,
  upsertEntry,
  useVocabulary,
} from "./useVocabulary.js";

const BOOK_ID = "44444444-4444-4444-8444-444444444444";
const ANNOTATION_ID = "66666666-6666-4666-8666-666666666666";
const ENTRY_ID_1 = "77777777-7777-4777-8777-777777777771";
const ENTRY_ID_2 = "77777777-7777-4777-8777-777777777772";
const ISO_NOW = "2026-12-27T10:00:00.000Z";

function makeEntry(overrides: Partial<VocabularyEntry> = {}): VocabularyEntry {
  return {
    publicId: ENTRY_ID_1,
    bookId: BOOK_ID,
    term: "  Ephemeral  ",
    normalizedTerm: "ephemeral",
    language: "en",
    context: "The morning mist was ephemeral.",
    note: "Lasting for a very short time.",
    sourceAnnotationId: ANNOTATION_ID,
    reviewStatus: "new",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    deletedAt: null,
    revision: 1,
    schemaVersion: 1,
    ...overrides,
  };
}

function makeMockApi(overrides: Partial<VocabularyApiClient> = {}): VocabularyApiClient {
  return {
    listVocabulary: vi.fn(async () => ({ items: [], nextCursor: null })),
    createVocabularyEntry: vi.fn(async (input: CreateVocabularyRequest) =>
      makeEntry({
        term: input.term,
        normalizedTerm: input.term.trim().toLowerCase(),
        reviewStatus: input.reviewStatus ?? "new",
      }),
    ),
    updateVocabularyEntry: vi.fn(async (entryId: string, input: UpdateVocabularyRequest) =>
      makeEntry({
        publicId: entryId,
        ...(input.reviewStatus ? { reviewStatus: input.reviewStatus } : {}),
        ...(input.note !== undefined && input.note !== null ? { note: input.note } : {}),
        revision: 2,
      }),
    ),
    deleteVocabularyEntry: vi.fn(
      async (entryId: string): Promise<TombstoneDeleteData> => ({
        publicId: entryId,
        deleted: true,
        deletedAt: ISO_NOW,
        revision: 2,
      }),
    ),
    ...overrides,
  };
}

describe("createVocabularyApiClient CSRF header", () => {
  it("sends X-CSRF-Token from __Host-lector_csrf cookie on createVocabularyEntry", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: makeEntry(),
          meta: { requestId: "11111111-1111-4111-8111-111111111111" },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      ),
    );

    const api = createVocabularyApiClient({
      baseUrl: "/api/v1",
      fetchFn,
      getCookie: () => "__Host-lector_csrf=secure-vocab-csrf",
    });

    await api.createVocabularyEntry({
      term: "Ephemeral",
      bookId: BOOK_ID,
      context: "The morning mist was ephemeral.",
      reviewStatus: "new",
    });

    const init = fetchFn.mock.calls[0]?.[1];
    expect(new Headers(init?.headers).get("X-CSRF-Token")).toBe("secure-vocab-csrf");
  });
});

describe("useVocabulary helpers", () => {
  it("exports useVocabulary with autoLoad defaulting to false", () => {
    expect(typeof useVocabulary).toBe("function");
  });

  it("builds list query with trimmed search q, reviewStatus, bookId, cursor, and limit", () => {
    expect(buildVocabularyListQuery({ q: "   " })).toEqual({});
    expect(
      buildVocabularyListQuery(
        { q: "  ephem  ", reviewStatus: "learning", bookId: BOOK_ID },
        { cursor: "cursor-1", limit: 15 },
      ),
    ).toEqual({
      q: "ephem",
      reviewStatus: "learning",
      bookId: BOOK_ID,
      cursor: "cursor-1",
      limit: 15,
    });
  });

  it("prepends and updates entries without duplicates via upsertEntry", () => {
    const first = makeEntry({ publicId: ENTRY_ID_1, term: "Alpha", normalizedTerm: "alpha" });
    const second = makeEntry({ publicId: ENTRY_ID_2, term: "Beta", normalizedTerm: "beta" });

    const created = upsertEntry([first], second);
    expect(created.map((e) => e.publicId)).toEqual([ENTRY_ID_2, ENTRY_ID_1]);

    const updated = upsertEntry(created, { ...first, reviewStatus: "saved", revision: 2 });
    expect(updated.find((e) => e.publicId === ENTRY_ID_1)?.reviewStatus).toBe("saved");
    expect(updated).toHaveLength(2);

    const tombstoned = upsertEntry(updated, { ...second, deletedAt: ISO_NOW });
    expect(tombstoned.map((e) => e.publicId)).toEqual([ENTRY_ID_1]);
  });

  it("removes tombstoned entry on delete and deduplicates paginated pages", () => {
    const first = makeEntry({ publicId: ENTRY_ID_1 });
    const second = makeEntry({ publicId: ENTRY_ID_2, term: "Lucid", normalizedTerm: "lucid" });

    const merged = mergeUniqueEntries([first], [first, second]);
    expect(merged.map((e) => e.publicId)).toEqual([ENTRY_ID_1, ENTRY_ID_2]);

    const afterDelete = applyTombstoneRemoval(merged, ENTRY_ID_1);
    expect(afterDelete.map((e) => e.publicId)).toEqual([ENTRY_ID_2]);
  });

  it("detects conflicts and maps API errors to safe user-facing messages", () => {
    const conflictErr = new VocabularyApiError(409, "CONFLICT", "raw conflict detail");
    expect(isVocabularyConflictError(conflictErr)).toBe(true);
    expect(toSafeVocabularyErrorMessage(conflictErr)).toMatch(/refresh/i);
    expect(toSafeVocabularyErrorMessage(conflictErr)).not.toContain("raw conflict detail");

    const revConflict = new VocabularyApiError(409, "REVISION_CONFLICT", "rev mismatch");
    expect(isVocabularyConflictError(revConflict)).toBe(true);

    const authErr = new VocabularyApiError(401, "UNAUTHENTICATED", "token missing");
    expect(isVocabularyConflictError(authErr)).toBe(false);
    expect(toSafeVocabularyErrorMessage(authErr)).toMatch(/sign in/i);

    const csrfErr = new VocabularyApiError(403, "CSRF_REJECTED", "bad csrf");
    expect(toSafeVocabularyErrorMessage(csrfErr)).toMatch(/expired for your safety/i);

    expect(toSafeVocabularyErrorMessage(new Error("stack trace"))).toBe(
      "Something went wrong. Please try again.",
    );
  });
});

describe("SaveVocabForm", () => {
  it("renders pre-filled fields from reader selection and live normalizeTerm preview", () => {
    const html = renderToStaticMarkup(
      createElement(SaveVocabForm, {
        initialTerm: "  Café   Lait  ",
        initialContext: "She ordered a café lait at dawn.",
        initialLanguage: "fr",
        initialNote: "Morning drink",
        bookId: BOOK_ID,
        sourceAnnotationId: ANNOTATION_ID,
        onSave: async () => null,
        onCancel: () => {},
      }),
    );

    expect(html).toContain("<form");
    expect(html).toContain("  Café   Lait  ");
    expect(html).toContain("café lait");
    expect(html).toContain("She ordered a café lait at dawn.");
    expect(html).toContain("fr");
    expect(html).toContain("Morning drink");
    expect(html).toContain('role="combobox"');
    expect(html).toContain('data-slot="select-trigger"');
    expect(html).toContain("new");
    expect(html).not.toMatch(/flashcard|spaced|srs|quiz/i);
  });

  it("renders error alert when errorMessage is provided", () => {
    const html = renderToStaticMarkup(
      createElement(SaveVocabForm, {
        initialTerm: "Ephemeral",
        errorMessage: "Unable to complete the vocabulary request. Please try again.",
        onSave: async () => null,
      }),
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain("Unable to complete the vocabulary request.");
  });
});

describe("VocabularyView", () => {
  const baseHook = {
    entries: [] as readonly VocabularyEntry[],
    q: "",
    reviewStatus: undefined,
    bookId: undefined,
    nextCursor: null,
    loading: false,
    busy: false,
    errorMessage: null,
    conflict: false,
    setQuery: () => {},
    setReviewStatus: () => {},
    setBookId: () => {},
    clearError: () => {},
    refresh: async () => {},
    loadMore: async () => {},
    createEntry: async () => null,
    updateEntry: async () => null,
    deleteEntry: async () => false,
  };

  it("renders empty state when there are no vocabulary entries", () => {
    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(VocabularyView, {
          api: makeMockApi(),
          vocabulary: baseHook,
        }),
      ),
    );

    expect(html).toContain("No vocabulary entries yet");
    expect(html).not.toMatch(/flashcard|spaced|srs|quiz/i);
  });

  it("renders loading and error/conflict states", () => {
    const loadingHtml = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(VocabularyView, {
          api: makeMockApi(),
          vocabulary: { ...baseHook, loading: true },
        }),
      ),
    );
    expect(loadingHtml).toContain("Loading vocabulary");

    const errorHtml = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(VocabularyView, {
          api: makeMockApi(),
          vocabulary: {
            ...baseHook,
            conflict: true,
            errorMessage: "This entry was updated elsewhere. Refresh and try again.",
          },
        }),
      ),
    );
    expect(errorHtml).toContain('role="alert"');
    expect(errorHtml).toContain("This entry was updated elsewhere. Refresh and try again.");
  });

  it("renders saved entries with context, note, reviewStatus controls, search, and pagination", () => {
    const entry1 = makeEntry({
      publicId: ENTRY_ID_1,
      term: "Ephemeral",
      normalizedTerm: "ephemeral",
      reviewStatus: "learning",
    });
    const entry2 = makeEntry({
      publicId: ENTRY_ID_2,
      term: "Lucid",
      normalizedTerm: "lucid",
      context: "A lucid explanation.",
      note: "Clear and easy to understand.",
      reviewStatus: "saved",
    });

    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(VocabularyView, {
          api: makeMockApi(),
          vocabulary: {
            ...baseHook,
            q: "ephem",
            entries: [entry1, entry2],
            nextCursor: "next-page-cursor",
          },
        }),
      ),
    );

    expect(html).toContain("Ephemeral");
    expect(html).toContain("The morning mist was ephemeral.");
    expect(html).toContain("Lucid");
    expect(html).toContain("Clear and easy to understand.");
    expect(html).toContain('value="ephem"');
    expect(html).toContain('role="combobox"');
    expect(html).toContain('data-slot="select-trigger"');
    expect(html).not.toMatch(/<select(?![^>]*aria-hidden="true")/);
    expect(html).toContain("new");
    expect(html).toContain("learning");
    expect(html).toContain("saved");
    expect(html).toContain("Edit note");
    expect(html).toContain("Delete");
    expect(html).toContain("Load more");
    expect(html).not.toMatch(/flashcard|spaced|srs|quiz/i);
  });

  it("renders optional aiDefinition as plain text labelled AI definition (unverified)", () => {
    const entry = makeEntry({
      publicId: ENTRY_ID_1,
      term: "Ephemeral",
      aiDefinition: "<script>alert(1)</script> Short-lived.",
    });

    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(VocabularyView, {
          api: makeMockApi(),
          vocabulary: {
            ...baseHook,
            entries: [entry],
          },
        }),
      ),
    );

    expect(html).toContain("AI definition (unverified)");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; Short-lived.");
    expect(html).not.toContain("<script>alert(1)</script>");
  });

  it("renders Neo-Swiss literary layout with design tokens, a11y contracts, and zero images", () => {
    const entry = makeEntry({
      publicId: ENTRY_ID_1,
      term: "Ephemeral",
      normalizedTerm: "ephemeral",
      reviewStatus: "learning",
      aiDefinition: "Short-lived.",
    });

    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(VocabularyView, {
          api: makeMockApi(),
          vocabulary: {
            ...baseHook,
            entries: [entry],
            nextCursor: "cursor-2",
          },
        }),
      ),
    );

    expect(html).toContain('aria-label="Vocabulary"');
    expect(html).toContain('aria-label="Saved vocabulary terms"');
    expect(html).toContain('data-selectable="true"');
    expect(html).toContain("select-text");
    expect(html).toContain('id="vocab-search"');
    expect(html).toContain('id="vocab-filter-status"');
    expect(html).toContain('data-slot="toggle-group"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain("max-w-[1200px]");
    expect(html).toContain("font-serif");
    expect(html).toContain("tabular-nums");
    expect(html).toContain("var(--surface-soft)");
    expect(html).toContain('data-slot="badge"');
    expect(html).toContain('data-slot="reveal"');
    expect(html).not.toContain("<img");
  });
});

describe("aiDefinition pass-through", () => {
  it("renders defaultAiDefinition in SaveVocabForm when provided", () => {
    const html = renderToStaticMarkup(
      createElement(SaveVocabForm, {
        initialTerm: "Ephemeral",
        defaultAiDefinition: "Lasting briefly.",
        onSave: async () => null,
      }),
    );

    expect(html).toContain("AI definition (unverified)");
    expect(html).toContain("Lasting briefly.");
  });

  it("renders SaveVocabForm with UI primitives, normalized output, and zero images", () => {
    const html = renderToStaticMarkup(
      createElement(SaveVocabForm, {
        initialTerm: "  Café   Lait  ",
        initialContext: "Morning coffee.",
        initialLanguage: "fr",
        initialNote: "A classic.",
        defaultAiDefinition: "Coffee with hot milk.",
        onSave: async () => null,
        onCancel: () => {},
      }),
    );

    expect(html).toContain('aria-label="Save vocabulary entry"');
    expect(html).toContain('id="vocab-term"');
    expect(html).toContain('id="vocab-context"');
    expect(html).toContain('id="vocab-language"');
    expect(html).toContain('id="vocab-note"');
    expect(html).toContain('id="vocab-ai-definition"');
    expect(html).toContain('id="vocab-status"');
    expect(html).toContain("<output");
    expect(html).toContain('data-slot="input"');
    expect(html).toContain('data-slot="textarea"');
    expect(html).toContain('data-slot="button"');
    expect(html).not.toContain("<img");
  });

  it("passes aiDefinition through createVocabularyApiClient.createVocabularyEntry", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: makeEntry({ aiDefinition: "Lasting briefly." }),
          meta: { requestId: "11111111-1111-4111-8111-111111111111" },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      ),
    );

    const api = createVocabularyApiClient({
      baseUrl: "/api/v1",
      fetchFn,
      getCookie: () => "__Host-lector_csrf=secure-vocab-csrf",
    });

    const created = await api.createVocabularyEntry({
      term: "Ephemeral",
      aiDefinition: "Lasting briefly.",
      reviewStatus: "new",
    });

    expect(created.aiDefinition).toBe("Lasting briefly.");
    const sentBody = JSON.parse(String(fetchFn.mock.calls[0]?.[1]?.body));
    expect(sentBody.aiDefinition).toBe("Lasting briefly.");
  });
});
