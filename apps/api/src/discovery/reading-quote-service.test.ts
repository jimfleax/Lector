import { describe, expect, it, vi } from "vitest";
import { createReadingQuoteService } from "./reading-quote-service.js";

function makeClock(iso = "2026-12-28T10:00:00.000Z") {
  let current = new Date(iso);
  return {
    now: () => current,
    advanceMs: (ms: number) => {
      current = new Date(current.getTime() + ms);
    },
  };
}

describe("createReadingQuoteService", () => {
  it("fetches from API Ninjas v2 using plural categories param and X-Api-Key header", async () => {
    const clock = makeClock("2026-12-28T10:00:00.000Z");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            quote: "Between the pages of a book is a divine place to be.",
            author: "Tony Collins",
            work: "In the Dark Shadow of Evil",
            categories: ["reading", "wisdom"],
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const service = createReadingQuoteService({
      apiKey: "test-secret-key",
      clock,
      fetchImpl: fetchMock,
    });

    const first = await service.getQuote();
    const second = await service.getQuote();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0] ?? [];
    expect(String(calledUrl)).toBe("https://api.api-ninjas.com/v2/quotes?categories=reading");
    expect(calledInit?.headers).toMatchObject({ "X-Api-Key": "test-secret-key" });

    expect(first).toMatchObject({
      quote: "Between the pages of a book is a divine place to be.",
      author: "Tony Collins",
      work: "In the Dark Shadow of Evil",
      source: "api_ninjas",
      dateKey: "2026-12-28",
    });
    expect(second).toEqual(first);
  });

  it("uses API_NINJAS_QUOTE_CATEGORY override when configured", async () => {
    const clock = makeClock("2026-12-29T10:00:00.000Z");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            quote: "Happiness is a quiet book.",
            author: "Author",
            work: "",
            categories: ["happiness"],
          },
        ]),
        { status: 200 },
      ),
    );

    const service = createReadingQuoteService({
      apiKey: "k",
      categoryOverride: "happiness",
      clock,
      fetchImpl: fetchMock,
    });

    const result = await service.getQuote();
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      "https://api.api-ninjas.com/v2/quotes?categories=happiness",
    );
    expect(result.work).toBeUndefined();
    expect(result.source).toBe("api_ninjas");
  });

  it("falls back to curated public-domain quotes when API key is missing or upstream fails", async () => {
    const clock = makeClock("2026-12-28T10:00:00.000Z");
    const noKeyService = createReadingQuoteService({ clock });
    const noKeyQuote = await noKeyService.getQuote();
    expect(noKeyQuote.source).toBe("fallback");
    expect(noKeyQuote.quote.length).toBeGreaterThan(10);

    const failingFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("nope", { status: 500 }));
    const failingService = createReadingQuoteService({
      apiKey: "k",
      clock,
      fetchImpl: failingFetch,
    });
    const fallbackQuote = await failingService.getQuote();
    expect(fallbackQuote.source).toBe("fallback");
  });

  it("honors refresh cooldown to protect API Ninjas quota", async () => {
    const clock = makeClock("2026-12-28T10:00:00.000Z");
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ quote: "First quote.", author: "One", categories: ["reading"] }]),
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ quote: "Second quote.", author: "Two", categories: ["reading"] }]),
        ),
      );

    const service = createReadingQuoteService({
      apiKey: "k",
      clock,
      fetchImpl: fetchMock,
      refreshCooldownMs: 10_000,
    });

    const q1 = await service.getQuote();
    clock.advanceMs(3_000);
    const qCooldown = await service.getQuote({ refresh: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(qCooldown.quote).toBe(q1.quote);

    clock.advanceMs(10_000);
    const q2 = await service.getQuote({ refresh: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(q2.quote).toBe("Second quote.");
  });

  it("refreshes automatically when the UTC date rolls over", async () => {
    const clock = makeClock("2026-12-28T23:59:59.000Z");
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ quote: "Day one.", author: "One", categories: ["reading"] }]),
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify([{ quote: "Day two.", author: "Two", categories: ["books"] }])),
      );

    const service = createReadingQuoteService({
      apiKey: "k",
      clock,
      fetchImpl: fetchMock,
    });

    const day1 = await service.getQuote();
    expect(day1.quote).toBe("Day one.");

    clock.advanceMs(5_000);
    const day2 = await service.getQuote();
    expect(day2.quote).toBe("Day two.");
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(
      "https://api.api-ninjas.com/v2/quotes?categories=books",
    );
  });
});
