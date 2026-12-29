import type { CatalogBookView, CatalogDownloadResolution } from "@lector/application";
import type {
  CatalogAssetDto,
  CatalogBookDto,
  CatalogDownloadManifest,
  DiscoverySuggestionsData,
} from "@lector/contracts";
import { CATALOG_LIMITS, type CatalogAsset, type CatalogEntry } from "@lector/domain";

/**
 * Maps a domain CatalogAsset to the public CatalogAssetDto.
 * SECURITY: Never exposes raw remote `downloadUrl` on public list/search responses.
 */
export function toCatalogAssetDto(asset: CatalogAsset): CatalogAssetDto {
  const dto: CatalogAssetDto = {
    assetId: asset.assetId,
    format: asset.format,
    mimeType: asset.mimeType,
    deliveryMode: asset.deliveryMode,
    directCorsAllowed: asset.directCorsAllowed,
    requiresGeneration: asset.requiresGeneration,
    licenseLabel: asset.licenseLabel,
    verifiedAt: asset.verifiedAt,
  };
  if (asset.estimatedSizeBytes !== undefined) {
    dto.estimatedSizeBytes = asset.estimatedSizeBytes;
  }
  return dto;
}

/**
 * Maps a domain CatalogEntry or CatalogBookView to the public CatalogBookDto.
 * Strips internal metadata (`normalizedTitle`, `dedupeKey`, `expiresAt`, `popularityScore`)
 * and strips raw remote `downloadUrl` from every asset.
 */
export function toCatalogBookDto(entry: CatalogEntry | CatalogBookView): CatalogBookDto {
  const dto: CatalogBookDto = {
    catalogId: entry.catalogId,
    source: entry.source,
    externalId: entry.externalId,
    title: entry.title,
    authors: [...entry.authors],
    languages: [...entry.languages],
    subjects: [...entry.subjects],
    licenseStatus: entry.licenseStatus,
    attributionUrl: entry.attributionUrl,
    assets: entry.assets.map(toCatalogAssetDto),
  };

  if (entry.description !== undefined) {
    dto.description = entry.description;
  }
  if (entry.publicationYear !== undefined) {
    dto.publicationYear = entry.publicationYear;
  }
  if (entry.coverUrl?.startsWith("https://")) {
    dto.coverUrl = entry.coverUrl;
  }
  if (entry.attributionNotice !== undefined) {
    dto.attributionNotice = entry.attributionNotice;
  }
  if ("alternateSources" in entry && entry.alternateSources && entry.alternateSources.length > 0) {
    dto.alternateSources = entry.alternateSources.map((alt) => ({
      catalogId: alt.catalogId,
      source: alt.source,
    }));
  }
  if ("alreadyInLibrary" in entry && typeof entry.alreadyInLibrary === "boolean") {
    dto.alreadyInLibrary = entry.alreadyInLibrary;
  }
  if ("libraryBookPublicId" in entry && typeof entry.libraryBookPublicId === "string") {
    dto.libraryBookPublicId = entry.libraryBookPublicId;
  }

  return dto;
}

/**
 * Maps a resolved CatalogDownloadResolution to the public manifest DTO for direct-CORS or >50MB flows.
 */
export function toCatalogDownloadManifestDto(
  resolution: CatalogDownloadResolution,
  expiresAt: Date,
): CatalogDownloadManifest {
  return {
    catalogId: resolution.entry.catalogId,
    assetId: resolution.asset.assetId,
    format: resolution.asset.format,
    mimeType: resolution.asset.mimeType,
    downloadUrl: resolution.targetUrl,
    allowedHosts: [...resolution.allowedHosts],
    suggestedFilename: resolution.suggestedFilename,
    maxBytes: CATALOG_LIMITS.manifestMaxBytes,
    expectedSha256: null,
    requiresGeneration: resolution.asset.requiresGeneration,
    expiresAt: expiresAt.toISOString(),
    attribution: {
      source: resolution.entry.source,
      licenseStatus: resolution.entry.licenseStatus,
      licenseLabel: resolution.asset.licenseLabel,
      attributionUrl: resolution.entry.attributionUrl,
    },
  };
}

/**
 * Adapts Open Catalog suggestions into the legacy DiscoverySuggestionsData shape
 * so `GET /api/v1/discover/suggestions` remains 100% backward-compatible.
 */
export function toDiscoverySuggestionsFromCatalog(
  catalogVersion: string,
  selectedInterestIds: readonly string[],
  items: readonly CatalogBookView[],
): DiscoverySuggestionsData {
  return {
    catalogVersion,
    selectedInterestIds: [...selectedInterestIds],
    suggestions: items.map((entry) => {
      const id =
        entry.source === "gutenberg" ? `pg-${entry.externalId}` : entry.catalogId.slice(0, 128);
      const authors = entry.authors.length > 0 ? [...entry.authors].slice(0, 20) : ["Unknown"];
      const summarySource = (entry.description ?? entry.title).trim();
      const summary = summarySource.length > 0 ? summarySource.slice(0, 1000) : entry.title;
      const interestIds =
        entry.subjects.length > 0
          ? entry.subjects.map((s) => s.slice(0, 64)).slice(0, 20)
          : ["general"];
      const format = entry.assets[0]?.format ?? "epub";
      const language = (entry.languages[0] ?? "en").slice(0, 16);

      const dto: DiscoverySuggestionsData["suggestions"][number] = {
        id,
        title: entry.title.slice(0, 300),
        authors: authors.map((a) => a.slice(0, 120)),
        summary,
        language: language.length >= 2 ? language : "en",
        format,
        interestIds,
        publicDomain: entry.licenseStatus === "public_domain",
      };

      if (entry.attributionUrl.startsWith("https://")) {
        dto.sourceUrl = entry.attributionUrl;
      }
      if (entry.coverUrl?.startsWith("https://")) {
        dto.coverUrl = entry.coverUrl;
      }
      return dto;
    }),
  };
}
