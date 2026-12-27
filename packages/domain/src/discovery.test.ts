import { describe, expect, it } from "vitest";
import {
  DISCOVERY_INTEREST_CATEGORIES,
  rankDiscoverySuggestions,
  validateDiscoveryCatalog,
} from "./discovery.js";

describe("discovery domain", () => {
  it("validates a well-formed curated public-domain catalog fixture", () => {
    const catalog = validateDiscoveryCatalog({
      version: "2026-12-v1",
      updatedAt: "2026-12-28T00:00:00.000Z",
      interests: [
        { id: "classic-literature", label: "Classic Literature", category: "fiction" },
        { id: "philosophy", label: "Philosophy", category: "nonfiction" },
        { id: "poetry", label: "Poetry", category: "literary" },
      ],
      suggestions: [
        {
          id: "pg-pride-and-prejudice",
          title: "Pride and Prejudice",
          authors: ["Jane Austen"],
          summary: "A witty portrait of manners and misjudgment.",
          language: "en",
          format: "epub",
          interestIds: ["classic-literature"],
          publicDomain: true,
          sourceUrl: "https://www.gutenberg.org/ebooks/1342",
        },
        {
          id: "pg-meditations",
          title: "Meditations",
          authors: ["Marcus Aurelius"],
          summary: "Personal reflections on Stoic philosophy.",
          language: "en",
          format: "epub",
          interestIds: ["philosophy"],
          publicDomain: true,
        },
      ],
    });

    expect(catalog.interests).toHaveLength(3);
    expect(catalog.suggestions).toHaveLength(2);
    for (const interest of catalog.interests) {
      expect(DISCOVERY_INTEREST_CATEGORIES).toContain(interest.category);
    }
    for (const suggestion of catalog.suggestions) {
      expect(suggestion.publicDomain).toBe(true);
      if (suggestion.sourceUrl !== undefined) {
        expect(suggestion.sourceUrl.startsWith("https://")).toBe(true);
      }
    }
  });

  it("rejects non-https sourceUrl and unknown interestIds", () => {
    expect(() =>
      validateDiscoveryCatalog({
        version: "1",
        updatedAt: "2026-12-28T00:00:00.000Z",
        interests: [{ id: "sci-fi", label: "Sci-Fi", category: "fiction" }],
        suggestions: [
          {
            id: "bad-url",
            title: "Bad",
            authors: ["Anon"],
            summary: "Test",
            language: "en",
            format: "epub",
            interestIds: ["sci-fi"],
            publicDomain: true,
            sourceUrl: "http://example.com/book",
          },
        ],
      }),
    ).toThrow(/https/i);

    expect(() =>
      validateDiscoveryCatalog({
        version: "1",
        updatedAt: "2026-12-28T00:00:00.000Z",
        interests: [{ id: "sci-fi", label: "Sci-Fi", category: "fiction" }],
        suggestions: [
          {
            id: "bad-interest",
            title: "Bad",
            authors: ["Anon"],
            summary: "Test",
            language: "en",
            format: "epub",
            interestIds: ["unknown"],
            publicDomain: true,
          },
        ],
      }),
    ).toThrow(/interest/i);
  });

  it("ranks matching suggestions by overlap count and respects limit", () => {
    const catalog = validateDiscoveryCatalog({
      version: "1",
      updatedAt: "2026-12-28T00:00:00.000Z",
      interests: [
        { id: "classic", label: "Classic", category: "fiction" },
        { id: "horror", label: "Horror", category: "fiction" },
        { id: "sci-fi", label: "Sci-Fi", category: "fiction" },
        { id: "history", label: "History", category: "nonfiction" },
      ],
      suggestions: [
        {
          id: "a",
          title: "Alpha",
          authors: ["A"],
          summary: "One match",
          language: "en",
          format: "epub",
          interestIds: ["classic"],
          publicDomain: true,
        },
        {
          id: "b",
          title: "Beta",
          authors: ["B"],
          summary: "Two matches",
          language: "en",
          format: "epub",
          interestIds: ["classic", "horror"],
          publicDomain: true,
        },
        {
          id: "c",
          title: "Gamma",
          authors: ["C"],
          summary: "Zero matches",
          language: "en",
          format: "txt",
          interestIds: ["history"],
          publicDomain: true,
        },
      ],
    });

    const ranked = rankDiscoverySuggestions(catalog, ["classic", "horror"]);
    expect(ranked.map((item) => item.id)).toEqual(["b", "a"]);

    const limited = rankDiscoverySuggestions(catalog, ["classic", "horror"], 1);
    expect(limited.map((item) => item.id)).toEqual(["b"]);

    const defaultAll = rankDiscoverySuggestions(catalog, [], 2);
    expect(defaultAll.map((item) => item.id)).toEqual(["a", "b"]);
  });
});
