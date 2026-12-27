import { describe, expect, it } from "vitest";
import {
  DiscoveryCatalogSchema,
  DiscoverySuggestionsQuerySchema,
  UpdateInterestsRequestSchema,
} from "./discovery.js";

describe("discovery contracts", () => {
  it("parses a valid discovery catalog fixture and rejects http sourceUrl", () => {
    const valid = {
      version: "2026-12-v1",
      updatedAt: "2026-12-28T00:00:00.000Z",
      interests: [{ id: "classic-literature", label: "Classic Literature", category: "fiction" }],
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
      ],
    };
    const parsed = DiscoveryCatalogSchema.parse(valid);
    expect(parsed.interests).toHaveLength(1);
    expect(parsed.suggestions).toHaveLength(1);

    expect(
      DiscoveryCatalogSchema.safeParse({
        ...valid,
        suggestions: [
          {
            ...valid.suggestions[0],
            sourceUrl: "http://example.com/book",
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects non-https sourceUrl and strict unknown fields", () => {
    expect(
      UpdateInterestsRequestSchema.safeParse({
        interests: ["classic-literature"],
        ownerId: "spoof",
      }).success,
    ).toBe(false);

    expect(DiscoverySuggestionsQuerySchema.safeParse({ limit: 500 }).success).toBe(false);

    expect(DiscoverySuggestionsQuerySchema.safeParse({ limit: "10" }).success).toBe(true);
  });
});
