import {
  type BookFormat,
  type CatalogAsset,
  type CatalogEntry,
  computeCatalogDedupeKey,
  isAllowedCatalogHost,
  isFormatEnabled,
  normalizeCatalogTitle,
} from "@lector/domain";
import type { SafeOutboundFetcher } from "../safe-outbound-fetcher.js";
import type { CatalogProviderAdapter, CatalogProviderSearchOptions } from "./gutenberg.js";

const HOSTED_DOAB_OAPEN_HOSTS: ReadonlySet<string> = new Set([
  "library.oapen.org",
  "directory.doabooks.org",
]);

interface DoabMetadataField {
  readonly key?: string;
  readonly value?: string;
}

interface DoabBitstream {
  readonly uuid?: string;
  readonly name?: string;
  readonly mimeType?: string;
  readonly sizeBytes?: number;
  readonly retrieveLink?: string;
}

interface DoabItem {
  readonly uuid?: string;
  readonly id?: string | number;
  readonly handle?: string;
  readonly metadata?: readonly DoabMetadataField[];
  readonly bitstreams?: readonly DoabBitstream[];
}

function getMetadataValues(item: DoabItem, key: string): string[] {
  const out: string[] = [];
  for (const field of item.metadata ?? []) {
    if (field.key === key && typeof field.value === "string" && field.value.trim().length > 0) {
      out.push(field.value.trim());
    }
  }
  return out;
}

function resolveBitstreamFormat(bitstream: DoabBitstream): BookFormat | null {
  const mime = (bitstream.mimeType ?? "").toLowerCase();
  const name = (bitstream.name ?? "").toLowerCase();
  let candidate: string | null = null;
  if (mime.includes("epub") || name.endsWith(".epub")) candidate = "epub";
  else if (mime.includes("pdf") || name.endsWith(".pdf")) candidate = "pdf";
  else return null;
  return isFormatEnabled(candidate) ? candidate : null;
}

function parseYear(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const match = /^(\d{4})/.exec(raw.trim());
  if (!match?.[1]) return undefined;
  const year = Number(match[1]);
  return Number.isInteger(year) && year > 0 && year <= 3000 ? year : undefined;
}

function resolveHostedBitstreamUrl(rawLink: string | undefined): string | null {
  if (!rawLink) return null;
  let url: URL;
  try {
    url = rawLink.startsWith("/")
      ? new URL(rawLink, "https://directory.doabooks.org")
      : new URL(rawLink);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase();
  if (!isAllowedCatalogHost(host) || !HOSTED_DOAB_OAPEN_HOSTS.has(host)) return null;
  return url.toString();
}

/**
 * Live DOAB & OAPEN adapter using the DSpace REST search API.
 * Strictly retains only allowlisted directly hosted bitstreams (`library.oapen.org`,
 * `directory.doabooks.org`) and drops external publisher pages.
 */
export function createDoabOapenAdapter(deps: {
  readonly fetcher: SafeOutboundFetcher;
}): CatalogProviderAdapter {
  return {
    source: "doab",
    async search(options: CatalogProviderSearchOptions): Promise<CatalogEntry[]> {
      const limit = Math.max(0, options.limit ?? 20);
      if (limit === 0) return [];

      const trimmedQuery = options.query.trim();
      if (trimmedQuery.length === 0) return [];

      const searchUrl = new URL("https://directory.doabooks.org/rest/search");
      searchUrl.searchParams.set("query", trimmedQuery);
      searchUrl.searchParams.set("expand", "metadata,bitstreams");
      searchUrl.searchParams.set("limit", String(limit));

      const response = await deps.fetcher.fetch(searchUrl.toString(), {
        signal: options.signal,
      });
      if (!response.ok) {
        throw new Error(`DOAB search failed with status ${response.status}`);
      }

      const payload = (await response.json()) as unknown;
      if (!Array.isArray(payload)) return [];

      const verifiedAt = options.verifiedAt ?? new Date().toISOString();
      const entries: CatalogEntry[] = [];

      for (const rawItem of payload) {
        if (entries.length >= limit) break;
        const item = rawItem as DoabItem;
        const externalId = String(item.uuid ?? item.id ?? "").trim();
        const title = getMetadataValues(item, "dc.title")[0];
        if (!externalId || !title) continue;

        const assets: CatalogAsset[] = [];
        for (const bitstream of item.bitstreams ?? []) {
          const format = resolveBitstreamFormat(bitstream);
          if (!format) continue;
          const downloadUrl = resolveHostedBitstreamUrl(bitstream.retrieveLink);
          if (!downloadUrl) continue;
          const assetId = `doab-${externalId}-${bitstream.uuid ?? format}`;
          assets.push({
            assetId,
            format,
            mimeType: format === "epub" ? "application/epub+zip" : "application/pdf",
            downloadUrl,
            ...(typeof bitstream.sizeBytes === "number" && bitstream.sizeBytes > 0
              ? { estimatedSizeBytes: bitstream.sizeBytes }
              : {}),
            deliveryMode: "stream",
            directCorsAllowed: false,
            requiresGeneration: false,
            licenseLabel: getMetadataValues(item, "dc.rights")[0] ?? "Open Access (DOAB/OAPEN)",
            verifiedAt,
          });
        }

        if (assets.length === 0) continue;

        const authors = getMetadataValues(item, "dc.contributor.author");
        const languages = getMetadataValues(item, "dc.language");
        const subjects = getMetadataValues(item, "dc.subject");
        const description = getMetadataValues(item, "dc.description.abstract")[0];
        const publicationYear = parseYear(getMetadataValues(item, "dc.date.issued")[0]);
        const isbn = getMetadataValues(item, "dc.identifier.isbn")[0];
        const attributionUrl = item.handle
          ? `https://directory.doabooks.org/handle/${item.handle}`
          : `https://directory.doabooks.org/rest/items/${encodeURIComponent(externalId)}`;

        const primaryLang = languages[0] ?? "en";
        entries.push({
          catalogId: `cat_doab_${externalId}`,
          source: "doab",
          externalId,
          title,
          normalizedTitle: normalizeCatalogTitle(title),
          authors: authors.length > 0 ? authors : ["Unknown"],
          languages: languages.length > 0 ? languages : ["en"],
          subjects,
          ...(description ? { description } : {}),
          ...(publicationYear !== undefined ? { publicationYear } : {}),
          licenseStatus: "open_access",
          attributionUrl,
          assets,
          dedupeKey: computeCatalogDedupeKey(title, authors[0] ?? "", primaryLang, isbn),
          verifiedAt,
        });
      }

      return entries;
    },
  };
}
