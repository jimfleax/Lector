import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { ReadingQuote } from "./ReadingQuote.js";
import {
  fetchReadingQuote,
  getInstantFallbackQuote,
  nextFallbackQuoteOffset,
} from "./reading-quote-api.js";

function render(node: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(ContextMenuProvider, null, node));
}

describe("ReadingQuote", () => {
  it("renders quote, author, and work citation with quiet colophon semantics", () => {
    const html = render(
      createElement(ReadingQuote, {
        autoLoad: false,
        initialQuote: {
          quote: "Between the pages of a book is a divine place to be.",
          author: "Tony Collins",
          work: "In the Dark Shadow of Evil",
          categories: ["reading"],
          source: "api_ninjas",
          dateKey: "2026-12-28",
          cachedAt: "2026-12-28T10:00:00.000Z",
        },
      }),
    );

    expect(html).toContain('aria-label="Daily reading quote"');
    expect(html).toContain("Between the pages of a book is a divine place to be.");
    expect(html).toContain("Tony Collins");
    expect(html).toContain("<cite");
    expect(html).toContain("In the Dark Shadow of Evil");
    expect(html).toContain('aria-label="Copy quote"');
    expect(html).toContain('aria-label="Show another reading quote"');
  });

  it("renders deterministically from the curated fallback pool without work when omitted", () => {
    const now = new Date("2026-12-28T12:00:00.000Z");
    const fallback = getInstantFallbackQuote(now);
    const html = render(
      createElement(ReadingQuote, {
        autoLoad: false,
        now,
      }),
    );

    expect(fallback.source).toBe("fallback");
    expect(html).toContain(fallback.author);
  });

  it("cycles fallback quotes when offset advances", () => {
    const now = new Date("2026-12-28T12:00:00.000Z");
    const first = getInstantFallbackQuote(now, 0);
    const second = getInstantFallbackQuote(now, nextFallbackQuoteOffset());
    expect(second.quote).not.toBe(first.quote);
  });
});

describe("fetchReadingQuote", () => {
  it("calls /discover/quote with credentials omitted and parses the envelope", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            quote: "We read to know we are not alone.",
            author: "C. S. Lewis",
            categories: ["reading"],
            source: "api_ninjas",
            dateKey: "2026-12-28",
            cachedAt: "2026-12-28T10:00:00.000Z",
          },
          meta: { requestId: "req-1" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const quote = await fetchReadingQuote({
      apiBaseUrl: "/api/v1",
      refresh: true,
      fetchImpl: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledWith("/api/v1/discover/quote?refresh=1", {
      method: "GET",
      headers: { Accept: "application/json" },
      credentials: "omit",
    });
    expect(quote.quote).toBe("We read to know we are not alone.");
    expect(quote.author).toBe("C. S. Lewis");
    expect(quote.source).toBe("api_ninjas");
  });
});
