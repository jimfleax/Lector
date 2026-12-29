import {
  type CatalogAsset,
  type CatalogEntry,
  computeCatalogDedupeKey,
  normalizeCatalogTitle,
} from "@lector/domain";
import type { SafeOutboundFetcher } from "../safe-outbound-fetcher.js";
import type { CatalogProviderAdapter, CatalogProviderSearchOptions } from "./gutenberg.js";

const WIKISOURCE_LANG_RE = /^[a-z]{2,3}$/;

interface WikisourceSearchHit {
  readonly pageid?: number;
  readonly title?: string;
  readonly snippet?: string;
}

function isAsciiWhitespace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f";
}

function startsWithScriptTagName(rawName: string): boolean {
  const lower = rawName.toLowerCase();
  if (!lower.startsWith("script")) return false;
  if (lower.length === 6) return true;
  const next = lower[6] ?? "";
  return isAsciiWhitespace(next) || next === "/";
}

function isOpeningScriptTag(tagContent: string): boolean {
  return startsWithScriptTagName(tagContent.trimStart());
}

function isClosingScriptTag(tagContent: string): boolean {
  const trimmed = tagContent.trimStart();
  if (!trimmed.startsWith("/")) return false;
  return startsWithScriptTagName(trimmed.slice(1).trimStart());
}

function stripHtmlTags(raw: string): string {
  const out: string[] = [];
  let textStart = 0;
  let tagDepth = 0;
  let inScript = false;
  let currentTag = "";

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i] ?? "";
    if (ch === "<") {
      if (inScript) {
        tagDepth = 1;
        currentTag = "";
      } else {
        if (tagDepth === 0 && i > textStart) {
          out.push(raw.slice(textStart, i));
        }
        tagDepth += 1;
        if (tagDepth === 1) {
          currentTag = "";
        }
      }
      continue;
    }

    if (tagDepth > 0) {
      if (ch === ">") {
        tagDepth -= 1;
        if (tagDepth === 0) {
          if (inScript) {
            if (isClosingScriptTag(currentTag)) {
              inScript = false;
            }
          } else if (isOpeningScriptTag(currentTag)) {
            inScript = true;
          }
          currentTag = "";
          textStart = i + 1;
        }
      } else if (tagDepth === 1 && currentTag.length < 16) {
        if (
          !(currentTag.length === 0 && isAsciiWhitespace(ch)) &&
          !(currentTag === "/" && isAsciiWhitespace(ch))
        ) {
          currentTag += ch;
        }
      }
    }
  }

  if (!inScript && tagDepth === 0 && textStart < raw.length) {
    out.push(raw.slice(textStart));
  }

  return out.join("").replace(/\s+/g, " ").trim();
}

function buildExportUrl(lang: string, pageTitle: string, format: "epub" | "pdf" | "txt"): string {
  const url = new URL("https://ws-export.wmcloud.org/");
  url.searchParams.set("lang", lang);
  url.searchParams.set("page", pageTitle);
  url.searchParams.set("format", format);
  return url.toString();
}

/**
 * Wikisource + WS-Export adapter.
 * Validates the ISO language prefix strictly and emits on-demand `ws-export.wmcloud.org`
 * asset URLs marked `requiresGeneration: true`.
 */
export function createWikisourceAdapter(deps: {
  readonly fetcher: SafeOutboundFetcher;
}): CatalogProviderAdapter {
  return {
    source: "wikisource",
    async search(options: CatalogProviderSearchOptions): Promise<CatalogEntry[]> {
      const limit = Math.max(0, options.limit ?? 15);
      if (limit === 0) return [];

      const lang = (options.language ?? "en").trim().toLowerCase();
      if (!WIKISOURCE_LANG_RE.test(lang)) {
        throw new Error(`Invalid Wikisource language code "${options.language ?? ""}"`);
      }

      const trimmedQuery = options.query.trim();
      if (trimmedQuery.length === 0) return [];

      const apiUrl = new URL(`https://${lang}.wikisource.org/w/api.php`);
      apiUrl.searchParams.set("action", "query");
      apiUrl.searchParams.set("list", "search");
      apiUrl.searchParams.set("srsearch", trimmedQuery);
      apiUrl.searchParams.set("srlimit", String(limit));
      apiUrl.searchParams.set("format", "json");
      apiUrl.searchParams.set("origin", "*");

      const response = await deps.fetcher.fetch(apiUrl.toString(), {
        signal: options.signal,
      });
      if (!response.ok) {
        throw new Error(`Wikisource search failed with status ${response.status}`);
      }

      const payload = (await response.json()) as {
        query?: { search?: readonly WikisourceSearchHit[] };
      };
      const hits = Array.isArray(payload.query?.search) ? payload.query.search : [];
      const verifiedAt = options.verifiedAt ?? new Date().toISOString();
      const entries: CatalogEntry[] = [];

      for (const hit of hits) {
        if (entries.length >= limit) break;
        const pageId = hit.pageid;
        const title = hit.title?.trim();
        if (typeof pageId !== "number" || !title) continue;

        const assets: CatalogAsset[] = [
          {
            assetId: `ws-${lang}-${pageId}-epub`,
            format: "epub",
            mimeType: "application/epub+zip",
            downloadUrl: buildExportUrl(lang, title, "epub"),
            deliveryMode: "stream",
            directCorsAllowed: false,
            requiresGeneration: true,
            licenseLabel: "Public Domain / CC (Wikisource)",
            verifiedAt,
          },
          {
            assetId: `ws-${lang}-${pageId}-pdf`,
            format: "pdf",
            mimeType: "application/pdf",
            downloadUrl: buildExportUrl(lang, title, "pdf"),
            deliveryMode: "stream",
            directCorsAllowed: false,
            requiresGeneration: true,
            licenseLabel: "Public Domain / CC (Wikisource)",
            verifiedAt,
          },
        ];

        entries.push({
          catalogId: `cat_wikisource_${lang}_${pageId}`,
          source: "wikisource",
          externalId: `${lang}:${pageId}`,
          title,
          normalizedTitle: normalizeCatalogTitle(title),
          authors: ["Wikisource Contributors"],
          languages: [lang],
          subjects: [],
          ...(hit.snippet ? { description: stripHtmlTags(hit.snippet) } : {}),
          licenseStatus: "public_domain",
          attributionUrl: `https://${lang}.wikisource.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`,
          assets,
          dedupeKey: computeCatalogDedupeKey(title, "", lang),
          verifiedAt,
        });
      }

      return entries;
    },
  };
}
