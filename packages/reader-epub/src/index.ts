/**
 * @lector/reader-epub
 * EPUB engine adapter powered by foliate-js, validated fflate ZIP loading,
 * and mandatory DOMPurify XHTML sanitization (ADR 0009).
 */
export {
  epubCapabilities,
  FoliateEpubEngine,
  type FoliateEpubEngineOptions,
  type PaginatorLayoutAttrs,
  resolvePaginatorLayoutAttrs,
} from "./epub-engine.js";
export {
  EPUB_CSP_CONTENT,
  EPUB_CSP_META,
  type EpubLoaderOptions,
  type EpubManifestItem,
  type EpubMetadata,
  type EpubSpineItem,
  type EpubTocEntry,
  expandXmlSelfClosingTags,
  extractTextQuote,
  loadValidatedEpubArchive,
  type SanitizedXhtmlResult,
  sanitizeEpubXhtml,
  type ValidatedEpubArchive,
} from "./zip-loader.js";
