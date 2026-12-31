import type { BookReview } from "@lector/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { BookReviewCard } from "./BookReviewCard.js";

function render(node: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(ContextMenuProvider, null, node));
}
import { ReviewsApiError, createReviewsApiClient } from "./reviews-api.js";

const REQ_ID = "00000000-0000-4000-8000-000000000002";
const BOOK_ID = "11111111-1111-4111-8111-111111111111";
const REVIEW_ID = "22222222-2222-4222-8222-222222222222";
const ISO_NOW = "2026-12-28T00:00:00.000Z";

function makeReview(overrides: Partial<BookReview> = {}): BookReview {
  return {
    publicId: REVIEW_ID,
    bookId: BOOK_ID,
    rating: 5,
    note: "Wonderful pacing.",
    isPrivate: true,
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    schemaVersion: 1,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("reviews-api", () => {
  it("fetches book review envelope (supports null)", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        data: null,
        meta: { requestId: REQ_ID },
      }),
    );

    const client = createReviewsApiClient({ fetchFn });
    const review = await client.getBookReview(BOOK_ID);
    expect(review).toBeNull();
    expect(fetchFn).toHaveBeenCalledWith(
      `/api/v1/books/${BOOK_ID}/review`,
      expect.objectContaining({
        method: "GET",
        credentials: "include",
      }),
    );
  });

  it("sends X-CSRF-Token on PUT /books/:bookId/review", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        data: makeReview(),
        meta: { requestId: REQ_ID },
      }),
    );

    const client = createReviewsApiClient({
      fetchFn,
      getCookie: (name) => (name === "__Host-lector_csrf" ? "csrf-rev-456" : undefined),
    });

    const saved = await client.upsertBookReview(BOOK_ID, {
      rating: 5,
      note: "Wonderful pacing.",
    });

    expect(saved.rating).toBe(5);
    expect(saved.isPrivate).toBe(true);

    const call = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe(`/api/v1/books/${BOOK_ID}/review`);
    expect(call[1].method).toBe("PUT");
    const headers = call[1].headers as Headers;
    expect(headers.get("X-CSRF-Token")).toBe("csrf-rev-456");
    expect(JSON.parse(String(call[1].body))).toEqual({
      rating: 5,
      note: "Wonderful pacing.",
    });
  });

  it("rejects out-of-bounds ratings before issuing network call", async () => {
    const fetchFn = vi.fn();
    const client = createReviewsApiClient({ fetchFn });

    await expect(client.upsertBookReview(BOOK_ID, { rating: 0 })).rejects.toThrow();
    await expect(client.upsertBookReview(BOOK_ID, { rating: 6 })).rejects.toThrow();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("throws ReviewsApiError on API failure", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse(
        {
          error: {
            code: "NOT_FOUND",
            message: "Book not found",
            requestId: REQ_ID,
          },
        },
        404,
      ),
    );

    const client = createReviewsApiClient({ fetchFn });
    await expect(client.getBookReview(BOOK_ID)).rejects.toBeInstanceOf(ReviewsApiError);
  });
});

describe("BookReviewCard", () => {
  it("renders private label, rating 1-5 select, note textarea, and Save review button", () => {
    const html = render(
      createElement(BookReviewCard, {
        bookId: BOOK_ID,
        initialReview: makeReview({ note: "<script>alert('xss')</script> great" }),
        onSave: () => undefined,
      }),
    );

    expect(html).toContain("Private — only visible to you");
    expect(html).toContain("Save review");
    expect(html).toContain('role="combobox"');
    expect(html).toContain('data-slot="select-trigger"');
    expect(html).not.toMatch(/<select(?![^>]*aria-hidden="true")/);
    expect(html).toContain("5 / 5");
    expect(html).toContain("<textarea");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(&#x27;xss&#x27;)&lt;/script&gt;");
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('aria-label="5 out of 5 stars"');
  });

  it("renders loading skeleton and saved status indicator", () => {
    const loadingHtml = render(
      createElement(BookReviewCard, {
        bookId: BOOK_ID,
        loading: true,
        onSave: () => undefined,
      }),
    );
    expect(loadingHtml).toContain("Loading review…");
    expect(loadingHtml).toContain('aria-busy="true"');

    const savedHtml = render(
      createElement(BookReviewCard, {
        bookId: BOOK_ID,
        initialReview: makeReview(),
        saved: true,
        onSave: () => undefined,
      }),
    );
    expect(savedHtml).toContain('role="status"');
    expect(savedHtml).toContain("Saved");
  });
});
