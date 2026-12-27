/**
 * @lector/domain — Curated discovery catalog taxonomy, validation, and ranking.
 *
 * RULE: Pure domain module — zero node, framework, database, browser, or external API imports.
 */

export const DISCOVERY_INTEREST_CATEGORIES = ["fiction", "nonfiction", "literary"] as const;
export type DiscoveryInterestCategory = (typeof DISCOVERY_INTEREST_CATEGORIES)[number];

export interface DiscoveryInterest {
  readonly id: string;
  readonly label: string;
  readonly category: DiscoveryInterestCategory;
}

export interface DiscoverySuggestion {
  readonly id: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly summary: string;
  readonly language: string;
  readonly format: string;
  readonly interestIds: readonly string[];
  readonly publicDomain: boolean;
  readonly sourceUrl?: string | undefined;
}

export interface DiscoveryCatalog {
  readonly version: string;
  readonly updatedAt: string;
  readonly interests: readonly DiscoveryInterest[];
  readonly suggestions: readonly DiscoverySuggestion[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Discovery catalog field "${field}" must be a non-empty string`);
  }
  return value.trim();
}

function isCategory(value: unknown): value is DiscoveryInterestCategory {
  return value === "fiction" || value === "nonfiction" || value === "literary";
}

export function validateDiscoveryCatalog(raw: unknown): DiscoveryCatalog {
  if (!isRecord(raw)) {
    throw new Error("Discovery catalog must be an object");
  }
  const version = assertNonEmptyString(raw.version, "version");
  const updatedAt = assertNonEmptyString(raw.updatedAt, "updatedAt");
  if (!Array.isArray(raw.interests) || raw.interests.length === 0) {
    throw new Error("Discovery catalog must contain at least one interest");
  }
  if (!Array.isArray(raw.suggestions)) {
    throw new Error("Discovery catalog suggestions must be an array");
  }

  const interestIds = new Set<string>();
  const interests: DiscoveryInterest[] = raw.interests.map((entry, idx) => {
    if (!isRecord(entry)) {
      throw new Error(`Discovery interest at index ${idx} must be an object`);
    }
    const id = assertNonEmptyString(entry.id, `interests[${idx}].id`);
    if (interestIds.has(id)) {
      throw new Error(`Duplicate discovery interest id "${id}"`);
    }
    interestIds.add(id);
    const label = assertNonEmptyString(entry.label, `interests[${idx}].label`);
    if (!isCategory(entry.category)) {
      throw new Error(
        `Discovery interest "${id}" has invalid category "${String(entry.category)}"`,
      );
    }
    return { id, label, category: entry.category };
  });

  const suggestionIds = new Set<string>();
  const suggestions: DiscoverySuggestion[] = raw.suggestions.map((entry, idx) => {
    if (!isRecord(entry)) {
      throw new Error(`Discovery suggestion at index ${idx} must be an object`);
    }
    const id = assertNonEmptyString(entry.id, `suggestions[${idx}].id`);
    if (suggestionIds.has(id)) {
      throw new Error(`Duplicate discovery suggestion id "${id}"`);
    }
    suggestionIds.add(id);
    const title = assertNonEmptyString(entry.title, `suggestions[${idx}].title`);
    if (!Array.isArray(entry.authors) || entry.authors.length === 0) {
      throw new Error(`Discovery suggestion "${id}" must have at least one author`);
    }
    const authors = entry.authors.map((author, authorIdx) =>
      assertNonEmptyString(author, `suggestions[${idx}].authors[${authorIdx}]`),
    );
    const summary = assertNonEmptyString(entry.summary, `suggestions[${idx}].summary`);
    const language = assertNonEmptyString(entry.language, `suggestions[${idx}].language`);
    const format = assertNonEmptyString(entry.format, `suggestions[${idx}].format`);
    if (!Array.isArray(entry.interestIds) || entry.interestIds.length === 0) {
      throw new Error(`Discovery suggestion "${id}" must reference at least one interest`);
    }
    const refs = entry.interestIds.map((ref, refIdx) => {
      const refId = assertNonEmptyString(ref, `suggestions[${idx}].interestIds[${refIdx}]`);
      if (!interestIds.has(refId)) {
        throw new Error(`Discovery suggestion "${id}" references unknown interest "${refId}"`);
      }
      return refId;
    });
    if (typeof entry.publicDomain !== "boolean") {
      throw new Error(`Discovery suggestion "${id}" must specify boolean publicDomain`);
    }
    let sourceUrl: string | undefined;
    if (entry.sourceUrl !== undefined) {
      const candidate = assertNonEmptyString(entry.sourceUrl, `suggestions[${idx}].sourceUrl`);
      if (!candidate.startsWith("https://")) {
        throw new Error(`Discovery suggestion "${id}" sourceUrl must use https://`);
      }
      sourceUrl = candidate;
    }
    return {
      id,
      title,
      authors,
      summary,
      language,
      format,
      interestIds: refs,
      publicDomain: entry.publicDomain,
      ...(sourceUrl !== undefined ? { sourceUrl } : {}),
    };
  });

  return { version, updatedAt, interests, suggestions };
}

export function rankDiscoverySuggestions(
  catalog: DiscoveryCatalog,
  selectedInterests: readonly string[],
  limit?: number,
): readonly DiscoverySuggestion[] {
  const maxItems =
    limit !== undefined && Number.isFinite(limit) && limit >= 0
      ? Math.floor(limit)
      : catalog.suggestions.length;

  const selected = new Set(selectedInterests.map((id) => id.trim()).filter((id) => id.length > 0));

  if (selected.size === 0) {
    return catalog.suggestions.slice(0, maxItems);
  }

  return catalog.suggestions
    .map((suggestion) => {
      let score = 0;
      for (const id of suggestion.interestIds) {
        if (selected.has(id)) score += 1;
      }
      return { suggestion, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.suggestion.title.localeCompare(b.suggestion.title);
    })
    .slice(0, maxItems)
    .map((entry) => entry.suggestion);
}
