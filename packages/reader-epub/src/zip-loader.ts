/**
 * @lector/reader-epub — Validated fflate ZIP loader + mandatory XHTML sanitizer for foliate-js.
 *
 * RULE: Zero electron, mongoose, hono, persistence, or node:* imports.
 */
import {
  type ReadableBinarySource,
  type TextQuoteAnchor,
  validateImportFile,
} from "@lector/reader-core";
import DOMPurify from "dompurify";
import { unzipSync } from "fflate";

export const EPUB_CSP_CONTENT =
  "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:;";

export const EPUB_CSP_META = `<meta http-equiv="Content-Security-Policy" content="${EPUB_CSP_CONTENT}" />`;

const UNSAFE_XML_ENTITY_RE = /<!ENTITY\b|<!DOCTYPE\b[^>]*(?:\bSYSTEM\b|\bPUBLIC\b|\[)/i;
const EXTERNAL_URL_RE = /^(?:https?:|\/\/|ftp:)/i;
const UNSAFE_SCHEME_RE = /^(?:javascript|vbscript|data):/i;
const UNSAFE_CSS_RE = /url\s*\(|expression\s*\(|@import\b/i;

export const MAX_EPUB_ENTRY_COUNT = 10_000;
export const MAX_EPUB_TOTAL_UNCOMPRESSED_BYTES = 250 * 1024 * 1024;

export interface SanitizedXhtmlResult {
  readonly html: string;
  readonly sanitizerUsed: "dompurify" | "fallback";
}

export interface EpubManifestItem {
  readonly id: string;
  readonly href: string;
  readonly mediaType: string;
  readonly properties?: string | undefined;
}

export interface EpubTocEntry {
  readonly id: string;
  readonly label: string;
  readonly href: string;
  readonly children?: readonly EpubTocEntry[] | undefined;
}

export interface EpubMetadata {
  readonly title: string;
  readonly authors: readonly string[];
  readonly language?: string | undefined;
  readonly layout: "reflowable" | "pre-paginated";
}

export interface EpubSpineItem {
  readonly idref: string;
  readonly href: string;
  readonly mediaType: string;
  readonly sanitizedHtml: string;
  readonly plainText: string;
  readonly rawByteLength: number;
  readonly sanitizerUsed: "dompurify" | "fallback";
}

export interface ValidatedEpubArchive {
  readonly fileName: string;
  readonly byteLength: number;
  readonly contentFingerprint: string;
  readonly opfPath: string;
  readonly metadata: EpubMetadata;
  readonly manifest: readonly EpubManifestItem[];
  readonly spine: readonly EpubSpineItem[];
  readonly toc: readonly EpubTocEntry[];
  readonly isFixedLayout: boolean;
  readonly parseMs: number;
  readonly entries: ReadonlyArray<{ filename: string }>;
  loadText(name: string): Promise<string | null>;
  loadBlob(name: string, type?: string): Promise<Blob | null>;
  getSize(name: string): number;
  createBlobUrl(content: string | Uint8Array, mimeType: string): string;
  revokeAll(): void;
  getActiveBlobCount(): number;
  getRevokedCount(): number;
}

export interface EpubLoaderOptions {
  /** Optional DOM Window for DOMPurify in test environments (e.g. jsdom/happy-dom). */
  readonly domWindow?: unknown;
  /** Optional maximum archive entry count (defaults to MAX_EPUB_ENTRY_COUNT). */
  readonly maxEntries?: number;
  /** Optional maximum total uncompressed bytes (defaults to MAX_EPUB_TOTAL_UNCOMPRESSED_BYTES). */
  readonly maxTotalUncompressedBytes?: number;
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

function stripTags(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveRelativePath(baseFile: string, target: string): string {
  const cleanTarget = target.split("#")[0]?.split("?")[0] ?? "";
  if (!cleanTarget) return baseFile;
  if (cleanTarget.startsWith("/")) return cleanTarget.slice(1);
  const slashIdx = baseFile.lastIndexOf("/");
  const baseDir = slashIdx >= 0 ? baseFile.slice(0, slashIdx) : "";
  const combined = baseDir ? `${baseDir}/${cleanTarget}` : cleanTarget;
  const parts = combined.split("/");
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (resolved.length === 0) {
        throw new Error(`Unsafe relative path in EPUB: ${target}`);
      }
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join("/");
}

function assertSafeXml(xml: string, entryPath: string): void {
  if (UNSAFE_XML_ENTITY_RE.test(xml)) {
    throw new Error(`Unsafe XML entity or DTD declaration in ${entryPath}`);
  }
}

function getAttr(tag: string, name: string): string | undefined {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const match = re.exec(tag);
  return match ? (match[1] ?? match[2]) : undefined;
}

function injectCspMeta(html: string): string {
  // Remove any pre-existing publication CSP meta tags to prevent policy weakening
  const cleaned = html.replace(
    /<meta\b[^>]*http-equiv\s*=\s*(?:"content-security-policy"|'content-security-policy'|content-security-policy)[^>]*\/?>/gi,
    "",
  );
  if (/<head\b[^>]*>/i.test(cleaned)) {
    return cleaned.replace(/<head\b[^>]*>/i, (match) => `${match}${EPUB_CSP_META}`);
  }
  if (/<html\b[^>]*>/i.test(cleaned)) {
    return cleaned.replace(/<html\b[^>]*>/i, (match) => `${match}<head>${EPUB_CSP_META}</head>`);
  }
  return `${EPUB_CSP_META}${cleaned}`;
}

function sanitizeCssValue(value: string): string {
  if (UNSAFE_CSS_RE.test(value)) return "";
  return value;
}

function fallbackSanitizeXhtml(rawHtml: string): string {
  let out = rawHtml;
  // Strip dangerous container elements including their contents
  for (const tag of ["script", "iframe", "object", "embed", "form", "noscript", "template"]) {
    const pairedRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "gi");
    const selfRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, "gi");
    out = out.replace(pairedRe, "");
    out = out.replace(selfRe, "");
  }
  // Strip dangerous void/head elements
  for (const tag of ["base", "link", "meta", "input", "button", "textarea", "select"]) {
    const pairedRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "gi");
    const selfRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, "gi");
    out = out.replace(pairedRe, "");
    out = out.replace(selfRe, "");
  }
  // Sanitize inline <style> blocks
  out = out.replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi, (_m, _attrs, cssText: string) => {
    if (UNSAFE_CSS_RE.test(cssText)) {
      const stripped = cssText
        .replace(/@import[^;]*;?/gi, "")
        .replace(/url\s*\([^)]*\)/gi, "none")
        .replace(/expression\s*\([^)]*\)/gi, "none");
      return `<style>${stripped}</style>`;
    }
    return `<style>${cssText}</style>`;
  });
  // Strip inline event handlers (on*) and unsafe URL/style attributes
  out = out.replace(/<([a-zA-Z][a-zA-Z0-9:-]*)(\s[^>]*?)?(\/?)>/g, (_m, tag, attrs = "", self) => {
    if (!attrs) return `<${tag}${self}>`;
    let cleanAttrs = attrs;
    // Remove all on* event handlers (quoted and unquoted)
    cleanAttrs = cleanAttrs.replace(/\s+on[a-zA-Z0-9_-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
    // Remove formaction / srcdoc / srcset
    cleanAttrs = cleanAttrs.replace(
      /\s+(?:formaction|srcdoc|srcset)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
      "",
    );
    // Sanitize href / src / xlink:href / poster / data
    cleanAttrs = cleanAttrs.replace(
      /\s+((?:xlink:)?href|src|poster|data)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
      (_am: string, attrName: string, dq?: string, sq?: string, uq?: string) => {
        const val = (dq ?? sq ?? uq ?? "").trim();
        if (UNSAFE_SCHEME_RE.test(val) || EXTERNAL_URL_RE.test(val)) {
          return "";
        }
        return ` ${attrName}="${val.replace(/"/g, "&quot;")}"`;
      },
    );
    // Sanitize inline style attributes
    cleanAttrs = cleanAttrs.replace(
      /\s+style\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
      (_sm: string, dq?: string, sq?: string) => {
        const safe = sanitizeCssValue(dq ?? sq ?? "");
        return safe ? ` style="${safe.replace(/"/g, "&quot;")}"` : "";
      },
    );
    return `<${tag}${cleanAttrs}${self}>`;
  });
  return out;
}

const HTML_NON_VOID_TAGS = new Set([
  "a",
  "abbr",
  "address",
  "article",
  "aside",
  "audio",
  "b",
  "bdi",
  "bdo",
  "blockquote",
  "body",
  "button",
  "canvas",
  "caption",
  "cite",
  "code",
  "colgroup",
  "data",
  "datalist",
  "dd",
  "del",
  "details",
  "dfn",
  "dialog",
  "div",
  "dl",
  "dt",
  "em",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "head",
  "header",
  "hgroup",
  "i",
  "iframe",
  "ins",
  "kbd",
  "label",
  "legend",
  "li",
  "main",
  "map",
  "mark",
  "menu",
  "meter",
  "nav",
  "noscript",
  "object",
  "ol",
  "optgroup",
  "option",
  "output",
  "p",
  "picture",
  "pre",
  "progress",
  "q",
  "rp",
  "rt",
  "ruby",
  "s",
  "samp",
  "search",
  "section",
  "select",
  "small",
  "span",
  "strong",
  "sub",
  "summary",
  "sup",
  "table",
  "tbody",
  "td",
  "template",
  "tfoot",
  "th",
  "thead",
  "time",
  "title",
  "tr",
  "u",
  "ul",
  "var",
  "video",
]);

function isTagNameChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 45 || // -
    code === 58 // :
  );
}

/**
 * Expands XML self-closing non-void HTML tags (e.g. `<a id="page_14"/>`, `<span/>`)
 * into explicit open/close pairs (`<a id="page_14"></a>`) BEFORE HTML5 parsing.
 * DOMPurify uses `text/html` by default (and its `application/xhtml+xml` mode
 * double-wraps whole documents), where HTML5 silently ignores the trailing `/` on
 * non-void elements and swallows the rest of the enclosing paragraph inside `<a>`.
 *
 * Skips comments, CDATA, processing instructions, DOCTYPE, quoted attribute values,
 * void HTML elements (`<br/>`, `<img/>`, `<meta/>`, ...), and foreign `<svg>`/`<math>`
 * subtrees where XML self-closing syntax is native.
 */
export function expandXmlSelfClosingTags(markup: string): string {
  if (!markup.includes("/>")) {
    return markup;
  }
  const len = markup.length;
  let out = "";
  let i = 0;
  let svgDepth = 0;
  let mathDepth = 0;

  while (i < len) {
    const lt = markup.indexOf("<", i);
    if (lt === -1) {
      out += markup.slice(i);
      break;
    }
    out += markup.slice(i, lt);

    // Comments: <!-- ... -->
    if (markup.startsWith("<!--", lt)) {
      const end = markup.indexOf("-->", lt + 4);
      const stop = end === -1 ? len : end + 3;
      out += markup.slice(lt, stop);
      i = stop;
      continue;
    }
    // CDATA: <![CDATA[ ... ]]>
    if (markup.startsWith("<![CDATA[", lt)) {
      const end = markup.indexOf("]]>", lt + 9);
      const stop = end === -1 ? len : end + 3;
      out += markup.slice(lt, stop);
      i = stop;
      continue;
    }
    // Processing instructions: <? ... ?>
    if (markup.startsWith("<?", lt)) {
      const end = markup.indexOf("?>", lt + 2);
      const stop = end === -1 ? len : end + 2;
      out += markup.slice(lt, stop);
      i = stop;
      continue;
    }
    // Declarations / DOCTYPE: <! ... >
    if (markup.startsWith("<!", lt)) {
      const end = markup.indexOf(">", lt + 2);
      const stop = end === -1 ? len : end + 1;
      out += markup.slice(lt, stop);
      i = stop;
      continue;
    }

    let pos = lt + 1;
    const isClosing = pos < len && markup[pos] === "/";
    if (isClosing) {
      pos += 1;
    }
    const nameStart = pos;
    while (pos < len && isTagNameChar(markup.charCodeAt(pos))) {
      pos += 1;
    }
    if (pos === nameStart) {
      out += "<";
      i = lt + 1;
      continue;
    }
    const rawTagName = markup.slice(nameStart, pos);
    const lowerTagName = rawTagName.toLowerCase();

    // Scan forward to the closing `>` while respecting quoted attribute values
    let quote: string | null = null;
    while (pos < len) {
      const ch = markup[pos];
      if (quote !== null) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === ">") {
        break;
      }
      pos += 1;
    }
    if (pos >= len) {
      out += markup.slice(lt);
      break;
    }

    const gt = pos;
    const tagEnd = gt + 1;
    const isForeignRootSvg = lowerTagName === "svg" || lowerTagName.endsWith(":svg");
    const isForeignRootMath = lowerTagName === "math" || lowerTagName.endsWith(":math");

    if (isClosing) {
      if (isForeignRootSvg && svgDepth > 0) svgDepth -= 1;
      if (isForeignRootMath && mathDepth > 0) mathDepth -= 1;
      out += markup.slice(lt, tagEnd);
      i = tagEnd;
      continue;
    }

    // Check if there is a trailing `/` before `>` (outside quotes)
    let beforeGt = gt - 1;
    while (beforeGt > nameStart && /\s/.test(markup[beforeGt] ?? "")) {
      beforeGt -= 1;
    }
    const isSelfClosing = beforeGt >= nameStart && markup[beforeGt] === "/";

    if (!isSelfClosing) {
      if (isForeignRootSvg) svgDepth += 1;
      if (isForeignRootMath) mathDepth += 1;
      out += markup.slice(lt, tagEnd);
      i = tagEnd;
      continue;
    }

    if (svgDepth === 0 && mathDepth === 0 && HTML_NON_VOID_TAGS.has(lowerTagName)) {
      // Trim whitespace immediately before `/` so `<a id="p1" />` becomes `<a id="p1"></a>`.
      let openEnd = beforeGt;
      while (openEnd > nameStart && /\s/.test(markup[openEnd - 1] ?? "")) {
        openEnd -= 1;
      }
      out += `${markup.slice(lt, openEnd)}></${rawTagName}>`;
      i = tagEnd;
      continue;
    }

    out += markup.slice(lt, tagEnd);
    i = tagEnd;
  }

  return out;
}

/**
 * Mandatory strict XHTML sanitizer for EPUB spine items.
 * Uses DOMPurify when a DOM Window is available; falls back to a deterministic
 * headless sanitizer in Node tests without a window.
 */
export function sanitizeEpubXhtml(rawHtml: string, domWindow?: unknown): SanitizedXhtmlResult {
  const normalizedHtml = expandXmlSelfClosingTags(rawHtml);
  const globalWin = (globalThis as { window?: unknown }).window;
  const win = domWindow ?? globalWin;

  if (win) {
    try {
      const purify = DOMPurify(win as unknown as Parameters<typeof DOMPurify>[0]);
      if (typeof purify.sanitize === "function") {
        purify.addHook("uponSanitizeAttribute", (_node, data) => {
          const name = data.attrName.toLowerCase();
          if (name.startsWith("on")) {
            data.keepAttr = false;
            return;
          }
          if (
            name === "href" ||
            name === "src" ||
            name === "xlink:href" ||
            name === "poster" ||
            name === "data"
          ) {
            const val = data.attrValue.trim();
            if (UNSAFE_SCHEME_RE.test(val) || EXTERNAL_URL_RE.test(val)) {
              data.keepAttr = false;
              return;
            }
          }
          if (name === "style" && UNSAFE_CSS_RE.test(data.attrValue)) {
            data.keepAttr = false;
          }
        });
        const clean = purify.sanitize(normalizedHtml, {
          WHOLE_DOCUMENT: true,
          FORBID_TAGS: [
            "script",
            "iframe",
            "object",
            "embed",
            "form",
            "input",
            "button",
            "textarea",
            "select",
            "base",
            "meta",
            "link",
            "noscript",
            "template",
          ],
          FORBID_ATTR: ["srcdoc", "formaction", "srcset"],
          ALLOW_DATA_ATTR: false,
        });
        purify.removeAllHooks();
        const sanitizedStr = String(clean);
        // Serialize through DOMParser + XMLSerializer so void tags (<meta/>, <br/>, <img/>)
        // and the XHTML namespace are guaranteed valid when loaded as application/xhtml+xml.
        const winLike = win as {
          DOMParser?: new () => {
            parseFromString(
              markup: string,
              type: string,
            ): {
              documentElement: {
                setAttribute(name: string, value: string): void;
                getAttribute(name: string): string | null;
                insertBefore?(node: unknown, ref: unknown): unknown;
                firstChild?: unknown;
              };
              head?: {
                querySelectorAll(sel: string): ArrayLike<{ remove(): void }>;
                prepend?(node: unknown): void;
                appendChild(node: unknown): unknown;
                firstChild?: unknown;
                insertBefore(node: unknown, ref: unknown): unknown;
              } | null;
              createElement(tag: string): {
                setAttribute(name: string, value: string): void;
              };
            };
          };
          XMLSerializer?: new () => {
            serializeToString(doc: unknown): string;
          };
        };
        if (
          typeof winLike.DOMParser === "function" &&
          typeof winLike.XMLSerializer === "function"
        ) {
          const doc = new winLike.DOMParser().parseFromString(sanitizedStr, "text/html");
          if (!doc.documentElement.getAttribute("xmlns")) {
            doc.documentElement.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
          }
          let head = doc.head ?? null;
          if (!head && doc.documentElement.insertBefore) {
            const createdHead = doc.createElement("head") as unknown as NonNullable<
              typeof doc.head
            >;
            doc.documentElement.insertBefore(createdHead, doc.documentElement.firstChild ?? null);
            head = createdHead;
          }
          if (head) {
            const existingMetas = head.querySelectorAll(
              'meta[http-equiv="Content-Security-Policy" i]',
            );
            for (let i = 0; i < existingMetas.length; i += 1) {
              existingMetas[i]?.remove();
            }
            const meta = doc.createElement("meta");
            meta.setAttribute("http-equiv", "Content-Security-Policy");
            meta.setAttribute("content", EPUB_CSP_CONTENT);
            if (typeof head.prepend === "function") {
              head.prepend(meta);
            } else {
              head.insertBefore(meta, head.firstChild ?? null);
            }
          }
          const xhtml = new winLike.XMLSerializer().serializeToString(doc);
          return {
            html: xhtml,
            sanitizerUsed: "dompurify",
          };
        }
        return {
          html: injectCspMeta(sanitizedStr),
          sanitizerUsed: "dompurify",
        };
      }
    } catch {
      // Fall through to deterministic sanitizer below
    }
  }

  return {
    html: injectCspMeta(fallbackSanitizeXhtml(normalizedHtml)),
    sanitizerUsed: "fallback",
  };
}

function parseContainerOpfPath(containerXml: string): string {
  assertSafeXml(containerXml, "META-INF/container.xml");
  const rootfileMatch = /<rootfile\b[^>]*>/i.exec(containerXml);
  if (!rootfileMatch) {
    throw new Error("EPUB container.xml missing <rootfile> entry");
  }
  const fullPath = getAttr(rootfileMatch[0], "full-path");
  if (!fullPath) {
    throw new Error("EPUB container.xml <rootfile> missing full-path attribute");
  }
  return fullPath;
}

function parseOpf(
  opfXml: string,
  opfPath: string,
): {
  metadata: EpubMetadata;
  manifest: EpubManifestItem[];
  spineIdrefs: string[];
  navHref?: string | undefined;
  ncxHref?: string | undefined;
} {
  assertSafeXml(opfXml, opfPath);

  const titleMatch =
    /<(?:[a-zA-Z0-9_-]+:)?title\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?title>/i.exec(opfXml);
  const title = titleMatch?.[1] ? decodeXmlEntities(titleMatch[1]) : "Untitled";

  const authors: string[] = [];
  const creatorRe =
    /<(?:[a-zA-Z0-9_-]+:)?creator\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?creator>/gi;
  let creatorMatch: RegExpExecArray | null = creatorRe.exec(opfXml);
  while (creatorMatch !== null) {
    const name = creatorMatch[1] ? decodeXmlEntities(creatorMatch[1]) : "";
    if (name) authors.push(name);
    creatorMatch = creatorRe.exec(opfXml);
  }

  const langMatch =
    /<(?:[a-zA-Z0-9_-]+:)?language\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?language>/i.exec(opfXml);
  const language = langMatch?.[1] ? decodeXmlEntities(langMatch[1]) : undefined;

  const isPrePaginated =
    /<meta\b[^>]*property\s*=\s*["']rendition:layout["'][^>]*>\s*pre-paginated\s*<\/meta>/i.test(
      opfXml,
    );

  const manifestMatch = /<manifest\b[^>]*>([\s\S]*?)<\/manifest>/i.exec(opfXml);
  if (!manifestMatch?.[1]) {
    throw new Error("EPUB OPF missing <manifest> section");
  }

  const manifest: EpubManifestItem[] = [];
  const byId = new Map<string, EpubManifestItem>();
  let navHref: string | undefined;
  let ncxHref: string | undefined;

  const itemRe = /<item\b[^>]*\/?>/gi;
  let itemMatch: RegExpExecArray | null = itemRe.exec(manifestMatch[1]);
  while (itemMatch !== null) {
    const tag = itemMatch[0];
    const id = getAttr(tag, "id");
    const rawHref = getAttr(tag, "href");
    const mediaType = getAttr(tag, "media-type") ?? "";
    const properties = getAttr(tag, "properties");
    if (id && rawHref) {
      const href = resolveRelativePath(opfPath, rawHref);
      const entry: EpubManifestItem = {
        id,
        href,
        mediaType,
        ...(properties !== undefined ? { properties } : {}),
      };
      manifest.push(entry);
      byId.set(id, entry);
      if (properties?.split(/\s+/).includes("nav")) {
        navHref = href;
      }
      if (mediaType === "application/x-dtbncx+xml") {
        ncxHref = href;
      }
    }
    itemMatch = itemRe.exec(manifestMatch[1]);
  }

  const spineMatch = /<spine\b([^>]*)>([\s\S]*?)<\/spine>/i.exec(opfXml);
  if (!spineMatch?.[2]) {
    throw new Error("EPUB OPF missing <spine> section");
  }

  const tocAttr = getAttr(spineMatch[1] ?? "", "toc");
  if (!ncxHref && tocAttr) {
    ncxHref = byId.get(tocAttr)?.href;
  }

  const spineIdrefs: string[] = [];
  const itemrefRe = /<itemref\b[^>]*\/?>/gi;
  let refMatch: RegExpExecArray | null = itemrefRe.exec(spineMatch[2]);
  while (refMatch !== null) {
    const idref = getAttr(refMatch[0], "idref");
    if (idref) spineIdrefs.push(idref);
    refMatch = itemrefRe.exec(spineMatch[2]);
  }

  if (spineIdrefs.length === 0) {
    throw new Error("EPUB OPF <spine> has no <itemref> entries");
  }

  return {
    metadata: {
      title,
      authors,
      ...(language !== undefined ? { language } : {}),
      layout: isPrePaginated ? "pre-paginated" : "reflowable",
    },
    manifest,
    spineIdrefs,
    ...(navHref !== undefined ? { navHref } : {}),
    ...(ncxHref !== undefined ? { ncxHref } : {}),
  };
}

function parseNavList(listHtml: string, navPath: string, prefix: string): EpubTocEntry[] {
  const entries: EpubTocEntry[] = [];
  let idx = 0;
  let liStart = listHtml.search(/<li\b/i);

  while (liStart >= 0) {
    // Find matching closing </li> tracking nested <li> depth
    const openEnd = listHtml.indexOf(">", liStart);
    if (openEnd < 0) break;
    let depth = 1;
    let cursor = openEnd + 1;
    let liEnd = -1;
    const tagRe = /<\/?li\b[^>]*>/gi;
    tagRe.lastIndex = cursor;
    let m: RegExpExecArray | null = tagRe.exec(listHtml);
    while (m !== null) {
      if (m[0].startsWith("</")) {
        depth -= 1;
        if (depth === 0) {
          liEnd = m.index;
          cursor = m.index + m[0].length;
          break;
        }
      } else {
        depth += 1;
      }
      m = tagRe.exec(listHtml);
    }
    if (liEnd < 0) break;

    const liInner = listHtml.slice(openEnd + 1, liEnd);
    const aMatch = /<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(liInner);
    const id = `${prefix}-${idx}`;
    idx += 1;

    const olStart = liInner.search(/<ol\b/i);
    let children: EpubTocEntry[] | undefined;
    if (olStart >= 0) {
      const olOpenEnd = liInner.indexOf(">", olStart);
      const olClose = liInner.lastIndexOf("</ol>");
      if (olOpenEnd >= 0 && olClose > olOpenEnd) {
        const parsedChildren = parseNavList(liInner.slice(olOpenEnd + 1, olClose), navPath, id);
        if (parsedChildren.length > 0) children = parsedChildren;
      }
    }

    if (aMatch) {
      const rawHref = getAttr(aMatch[1] ?? "", "href") ?? "";
      const label = decodeXmlEntities(stripTags(aMatch[2] ?? "")) || "Section";
      const hashIdx = rawHref.indexOf("#");
      const filePart = hashIdx >= 0 ? rawHref.slice(0, hashIdx) : rawHref;
      const fragment = hashIdx >= 0 ? rawHref.slice(hashIdx) : "";
      const resolvedFile = filePart ? resolveRelativePath(navPath, filePart) : navPath;
      entries.push({
        id,
        label,
        href: `${resolvedFile}${fragment}`,
        ...(children ? { children } : {}),
      });
    }

    const nextRel = listHtml.slice(cursor).search(/<li\b/i);
    liStart = nextRel >= 0 ? cursor + nextRel : -1;
  }

  return entries;
}

function parseNavXhtml(navXml: string, navPath: string): EpubTocEntry[] {
  assertSafeXml(navXml, navPath);
  const tocNavMatch =
    /<nav\b[^>]*(?:epub:type|type)\s*=\s*["'][^"']*\btoc\b[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i.exec(
      navXml,
    );
  const scope = tocNavMatch?.[1] ?? navXml;
  const olStart = scope.search(/<ol\b/i);
  if (olStart < 0) return [];
  const olOpenEnd = scope.indexOf(">", olStart);
  const olClose = scope.lastIndexOf("</ol>");
  if (olOpenEnd < 0 || olClose <= olOpenEnd) return [];
  return parseNavList(scope.slice(olOpenEnd + 1, olClose), navPath, "toc");
}

function parseNcxNavPoints(xml: string, ncxPath: string, prefix: string): EpubTocEntry[] {
  const entries: EpubTocEntry[] = [];
  let idx = 0;
  let start = xml.search(/<navPoint\b/i);

  while (start >= 0) {
    const openEnd = xml.indexOf(">", start);
    if (openEnd < 0) break;
    let depth = 1;
    let cursor = openEnd + 1;
    let end = -1;
    const tagRe = /<\/?navPoint\b[^>]*>/gi;
    tagRe.lastIndex = cursor;
    let m: RegExpExecArray | null = tagRe.exec(xml);
    while (m !== null) {
      if (m[0].startsWith("</")) {
        depth -= 1;
        if (depth === 0) {
          end = m.index;
          cursor = m.index + m[0].length;
          break;
        }
      } else {
        depth += 1;
      }
      m = tagRe.exec(xml);
    }
    if (end < 0) break;

    const inner = xml.slice(openEnd + 1, end);
    const labelMatch =
      /<navLabel\b[^>]*>[\s\S]*?<text\b[^>]*>([\s\S]*?)<\/text>[\s\S]*?<\/navLabel>/i.exec(inner);
    const contentMatch = /<content\b[^>]*\/?>/i.exec(inner);
    const id = getAttr(xml.slice(start, openEnd + 1), "id") ?? `${prefix}-${idx}`;
    idx += 1;

    const label = labelMatch?.[1] ? decodeXmlEntities(labelMatch[1]) : "Section";
    const rawSrc = contentMatch ? (getAttr(contentMatch[0], "src") ?? "") : "";
    const hashIdx = rawSrc.indexOf("#");
    const filePart = hashIdx >= 0 ? rawSrc.slice(0, hashIdx) : rawSrc;
    const fragment = hashIdx >= 0 ? rawSrc.slice(hashIdx) : "";
    const resolvedFile = filePart ? resolveRelativePath(ncxPath, filePart) : ncxPath;

    const childStart = inner.search(/<navPoint\b/i);
    const children = childStart >= 0 ? parseNcxNavPoints(inner.slice(childStart), ncxPath, id) : [];

    entries.push({
      id,
      label,
      href: `${resolvedFile}${fragment}`,
      ...(children.length > 0 ? { children } : {}),
    });

    const nextRel = xml.slice(cursor).search(/<navPoint\b/i);
    start = nextRel >= 0 ? cursor + nextRel : -1;
  }

  return entries;
}

function parseNcx(ncxXml: string, ncxPath: string): EpubTocEntry[] {
  assertSafeXml(ncxXml, ncxPath);
  const navMapMatch = /<navMap\b[^>]*>([\s\S]*?)<\/navMap>/i.exec(ncxXml);
  if (!navMapMatch?.[1]) return [];
  return parseNcxNavPoints(navMapMatch[1], ncxPath, "ncx");
}

export function extractTextQuote(plainText: string, offset = 0, maxLen = 64): TextQuoteAnchor {
  const safeOffset = Math.max(0, Math.min(offset, plainText.length));
  const exact = plainText.slice(safeOffset, safeOffset + maxLen).trim();
  const prefixStart = Math.max(0, safeOffset - 24);
  const prefix = safeOffset > 0 ? plainText.slice(prefixStart, safeOffset).trim() : undefined;
  const suffixStart = safeOffset + exact.length;
  const suffix =
    suffixStart < plainText.length
      ? plainText.slice(suffixStart, suffixStart + 24).trim()
      : undefined;
  return {
    exact,
    ...(prefix ? { prefix } : {}),
    ...(suffix ? { suffix } : {}),
  };
}

/**
 * Validates an untrusted EPUB via @lector/reader-core before inflating with fflate,
 * parses OPF/TOC/spine, pre-sanitizes every XHTML spine entry, and returns a
 * foliate-js compatible loader with Blob URL lifecycle tracking.
 */
export async function loadValidatedEpubArchive(
  source: ReadableBinarySource,
  options: EpubLoaderOptions = {},
): Promise<ValidatedEpubArchive> {
  const startMs = typeof performance !== "undefined" ? performance.now() : Date.now();
  const bytes = await source.readAll();

  const validated = await validateImportFile({
    fileName: source.fileName,
    bytes,
    ...(source.mimeType !== undefined ? { mimeType: source.mimeType } : {}),
  });
  if (validated.format !== "epub") {
    throw new Error(`Expected EPUB source, got ${validated.format}`);
  }

  const maxEntries = options.maxEntries ?? MAX_EPUB_ENTRY_COUNT;
  const maxTotalUncompressedBytes =
    options.maxTotalUncompressedBytes ?? MAX_EPUB_TOTAL_UNCOMPRESSED_BYTES;
  let entryCount = 0;
  let declaredUncompressedBytes = 0;

  const rawEntries = unzipSync(bytes, {
    filter(info) {
      entryCount += 1;
      if (entryCount > maxEntries) {
        throw new Error(`EPUB archive exceeds maximum entry count (${maxEntries})`);
      }
      if (Number.isFinite(info.originalSize) && info.originalSize > 0) {
        declaredUncompressedBytes += info.originalSize;
        if (declaredUncompressedBytes > maxTotalUncompressedBytes) {
          throw new Error(
            `EPUB archive exceeds maximum uncompressed size (${maxTotalUncompressedBytes} bytes)`,
          );
        }
      }
      return true;
    },
  });
  let actualUncompressedBytes = 0;
  const entryMap = new Map<string, Uint8Array>();
  const lowerMap = new Map<string, Uint8Array>();
  for (const [name, data] of Object.entries(rawEntries)) {
    actualUncompressedBytes += data.byteLength;
    if (actualUncompressedBytes > maxTotalUncompressedBytes) {
      throw new Error(
        `EPUB archive exceeds maximum uncompressed size (${maxTotalUncompressedBytes} bytes)`,
      );
    }
    entryMap.set(name, data);
    lowerMap.set(name.toLowerCase(), data);
  }

  const getBytes = (name: string): Uint8Array | undefined =>
    entryMap.get(name) ?? lowerMap.get(name.toLowerCase());

  const containerBytes = getBytes("META-INF/container.xml");
  if (!containerBytes) {
    throw new Error("EPUB missing META-INF/container.xml");
  }
  const opfPath = parseContainerOpfPath(decodeUtf8(containerBytes));
  const opfBytes = getBytes(opfPath);
  if (!opfBytes) {
    throw new Error(`EPUB missing OPF package at ${opfPath}`);
  }

  const parsed = parseOpf(decodeUtf8(opfBytes), opfPath);
  const manifestById = new Map(parsed.manifest.map((item) => [item.id, item]));

  const spine: EpubSpineItem[] = [];
  for (const idref of parsed.spineIdrefs) {
    const item = manifestById.get(idref);
    if (!item) {
      throw new Error(`EPUB spine references missing manifest item: ${idref}`);
    }
    const itemBytes = getBytes(item.href);
    if (!itemBytes) {
      throw new Error(`EPUB spine item missing from archive: ${item.href}`);
    }
    const rawHtml = decodeUtf8(itemBytes);
    assertSafeXml(rawHtml, item.href);
    const { html: sanitizedHtml, sanitizerUsed } = sanitizeEpubXhtml(rawHtml, options.domWindow);
    spine.push({
      idref,
      href: item.href,
      mediaType: item.mediaType || "application/xhtml+xml",
      sanitizedHtml,
      plainText: stripTags(sanitizedHtml),
      rawByteLength: itemBytes.byteLength,
      sanitizerUsed,
    });
  }

  let toc: EpubTocEntry[] = [];
  if (parsed.navHref) {
    const navBytes = getBytes(parsed.navHref);
    if (navBytes) {
      toc = parseNavXhtml(decodeUtf8(navBytes), parsed.navHref);
    }
  }
  if (toc.length === 0 && parsed.ncxHref) {
    const ncxBytes = getBytes(parsed.ncxHref);
    if (ncxBytes) {
      toc = parseNcx(decodeUtf8(ncxBytes), parsed.ncxHref);
    }
  }
  if (toc.length === 0) {
    toc = spine.map((s, idx) => ({
      id: `spine-${idx}`,
      label: `Section ${idx + 1}`,
      href: s.href,
    }));
  }

  const activeBlobs = new Set<string>();
  let revokedCount = 0;

  const createBlobUrl = (content: string | Uint8Array, mimeType: string): string => {
    const blob =
      typeof content === "string"
        ? new Blob([content], { type: mimeType })
        : new Blob(
            [
              content.buffer.slice(
                content.byteOffset,
                content.byteOffset + content.byteLength,
              ) as ArrayBuffer,
            ],
            { type: mimeType },
          );
    const url =
      typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
        ? URL.createObjectURL(blob)
        : `blob:headless/${activeBlobs.size + 1}`;
    activeBlobs.add(url);
    return url;
  };

  const revokeAll = (): void => {
    for (const url of activeBlobs) {
      if (
        !url.startsWith("blob:headless/") &&
        typeof URL !== "undefined" &&
        typeof URL.revokeObjectURL === "function"
      ) {
        URL.revokeObjectURL(url);
      }
      revokedCount += 1;
    }
    activeBlobs.clear();
  };

  const spineByLower = new Map(spine.map((s) => [s.href.toLowerCase(), s]));
  const sanitizedAssetCache = new Map<string, string>();
  const getSanitizedAsset = (name: string, raw: Uint8Array): string => {
    const key = name.toLowerCase();
    const cached = sanitizedAssetCache.get(key);
    if (cached !== undefined) return cached;
    const clean = sanitizeEpubXhtml(decodeUtf8(raw), options.domWindow).html;
    sanitizedAssetCache.set(key, clean);
    return clean;
  };

  const endMs = typeof performance !== "undefined" ? performance.now() : Date.now();
  const parseMs = Math.max(0, Math.round((endMs - startMs) * 100) / 100);

  return {
    fileName: validated.fileName,
    byteLength: validated.byteLength,
    contentFingerprint: validated.contentFingerprint,
    opfPath,
    metadata: parsed.metadata,
    manifest: parsed.manifest,
    spine,
    toc,
    isFixedLayout: parsed.metadata.layout === "pre-paginated",
    parseMs,
    entries: Array.from(entryMap.keys()).map((filename) => ({ filename })),
    async loadText(name: string): Promise<string | null> {
      const spineItem = spineByLower.get(name.toLowerCase());
      if (spineItem) return spineItem.sanitizedHtml;
      const raw = getBytes(name);
      if (!raw) return null;
      if (/\.(xhtml|html|htm|svg)$/i.test(name)) {
        return getSanitizedAsset(name, raw);
      }
      return decodeUtf8(raw);
    },
    async loadBlob(name: string, type?: string): Promise<Blob | null> {
      const spineItem = spineByLower.get(name.toLowerCase());
      if (spineItem) {
        return new Blob([spineItem.sanitizedHtml], { type: type ?? spineItem.mediaType });
      }
      const raw = getBytes(name);
      if (!raw) return null;
      if (/\.(xhtml|html|htm|svg)$/i.test(name)) {
        const clean = getSanitizedAsset(name, raw);
        return new Blob([clean], { type: type ?? "application/xhtml+xml" });
      }
      if (/\.js$/i.test(name)) {
        // Hard block script assets even if referenced directly
        return null;
      }
      const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
      return new Blob([buf], { type: type ?? "application/octet-stream" });
    },
    getSize(name: string): number {
      return getBytes(name)?.byteLength ?? 0;
    },
    createBlobUrl,
    revokeAll,
    getActiveBlobCount(): number {
      return activeBlobs.size;
    },
    getRevokedCount(): number {
      return revokedCount;
    },
  };
}
