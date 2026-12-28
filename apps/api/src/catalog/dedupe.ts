import type { CatalogAsset, CatalogEntry, CatalogSource } from "@lector/domain";

export interface CatalogAlternateSource {
  readonly source: CatalogSource;
  readonly catalogId: string;
  readonly externalId: string;
  readonly attributionUrl: string;
}

export interface DeduplicatedCatalogEntry extends CatalogEntry {
  readonly alternateSources: readonly CatalogAlternateSource[];
}

const FORMAT_QUALITY_SCORE: Readonly<Record<string, number>> = {
  epub: 40,
  pdf: 30,
  html: 20,
  txt: 10,
};

function scoreAssetSet(assets: readonly CatalogAsset[]): number {
  let score = 0;
  for (const asset of assets) {
    score += FORMAT_QUALITY_SCORE[asset.format] ?? 0;
    if (!asset.requiresGeneration) score += 10;
    if (asset.directCorsAllowed) score += 2;
    if (asset.downloadUrl) score += 1;
  }
  return score;
}

function compareEntries(a: CatalogEntry, b: CatalogEntry): number {
  const assetDiff = scoreAssetSet(b.assets) - scoreAssetSet(a.assets);
  if (assetDiff !== 0) return assetDiff;
  return (b.popularityScore ?? 0) - (a.popularityScore ?? 0);
}

/**
 * Merges duplicate catalog entries sharing the same `dedupeKey`.
 * Picks the entry with the highest-quality verified asset set and records
 * all other distinct source listings inside `alternateSources[]`.
 */
export function deduplicateCatalogEntries(
  entries: readonly CatalogEntry[],
): DeduplicatedCatalogEntry[] {
  const groups = new Map<string, CatalogEntry[]>();
  const order: string[] = [];

  for (const entry of entries) {
    const existing = groups.get(entry.dedupeKey);
    if (existing) {
      existing.push(entry);
    } else {
      groups.set(entry.dedupeKey, [entry]);
      order.push(entry.dedupeKey);
    }
  }

  const results: DeduplicatedCatalogEntry[] = [];
  for (const key of order) {
    const group = groups.get(key);
    if (!group || group.length === 0) continue;

    let winner = group[0] as CatalogEntry;
    for (let i = 1; i < group.length; i += 1) {
      const candidate = group[i] as CatalogEntry;
      if (compareEntries(candidate, winner) < 0) {
        winner = candidate;
      }
    }

    const seen = new Set<string>([`${winner.source}:${winner.catalogId}`]);
    const alternateSources: CatalogAlternateSource[] = [];
    for (const candidate of group) {
      const id = `${candidate.source}:${candidate.catalogId}`;
      if (seen.has(id)) continue;
      seen.add(id);
      alternateSources.push({
        source: candidate.source,
        catalogId: candidate.catalogId,
        externalId: candidate.externalId,
        attributionUrl: candidate.attributionUrl,
      });
    }

    results.push({
      ...winner,
      alternateSources,
    });
  }

  return results;
}
