/**
 * @lector/reader-text — Strict HTML sanitization and sandboxed iframe builder (ADR 0010).
 *
 * Uses DOMPurify as the primary sanitizer whenever a DOM Window is available (browser
 * or injected `window`). In headless Node environments without a DOM Window, applies a
 * deterministic allowlist/denylist fallback sanitizer and truthfully reports which path ran.
 *
 * Zero node:* imports.
 */
import createDOMPurify from "dompurify";

export const HTML_CSP_CONTENT =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:;";

/** Strictly empty sandbox: NO allow-scripts, NO allow-same-origin, NO allow-popups. */
export const HTML_IFRAME_SANDBOX = "";

const FORBID_TAGS = [
  "script",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "form",
  "input",
  "button",
  "select",
  "textarea",
  "base",
  "link",
  "meta",
  "style",
  "noscript",
  "svg",
  "math",
] as const;

const FORBID_TAG_SET = new Set<string>(FORBID_TAGS);

const BLOCKED_TAGS_WITH_CONTENT = new Set<string>([
  "script",
  "iframe",
  "frame",
  "frameset",
  "object",
  "applet",
  "style",
  "noscript",
  "svg",
  "math",
]);

const ALLOWED_TAGS = new Set<string>([
  "html",
  "head",
  "body",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "br",
  "hr",
  "div",
  "span",
  "article",
  "section",
  "header",
  "footer",
  "main",
  "nav",
  "aside",
  "blockquote",
  "pre",
  "code",
  "em",
  "strong",
  "b",
  "i",
  "u",
  "s",
  "small",
  "sub",
  "sup",
  "mark",
  "abbr",
  "cite",
  "q",
  "ul",
  "ol",
  "li",
  "dl",
  "dt",
  "dd",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "caption",
  "figure",
  "figcaption",
  "img",
  "a",
]);

const URL_RESOURCE_ATTRS = new Set<string>([
  "src",
  "srcset",
  "poster",
  "background",
  "data",
  "action",
  "formaction",
  "xlink:href",
]);

const ALLOWED_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,/i;
const WHITESPACE_RE = /\s+/g;
const SAFE_LINK_SCHEME_RE = /^(?:https?:|mailto:|#)/i;
const SCHEME_PREFIX_RE = /^[a-z][a-z0-9+.-]*:/i;

const DANGEROUS_CSS_DECLARATION_RE = /(?:url\s*\(|expression\s*\(|-moz-binding|behavior\s*:)/i;
const BLOCK_TAG_NEWLINE_RE =
  /<\/?(?:p|div|li|h[1-6]|blockquote|pre|tr|section|article|header|footer|dt|dd)\b[^>]*>|<(?:br|hr)\b[^>]*\/?>/gi;
const HTML_ENTITY_RE = /&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi;
const NAMED_HTML_ENTITIES = new Map<string, string>([
  ["nbsp", " "],
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
]);

/**
 * Strips delimited comments in linear time using indexOf scanning.
 * Replaces each closed comment with a single space so adjacent slices cannot
 * re-form a comment opener; drops unclosed trailing comments to EOF.
 */
function stripComments(input: string, open: string, close: string): string {
  let result = "";
  let cursor = 0;
  while (cursor < input.length) {
    const start = input.indexOf(open, cursor);
    if (start === -1) {
      result += input.slice(cursor);
      break;
    }
    result += input.slice(cursor, start);
    const end = input.indexOf(close, start + open.length);
    if (end === -1) {
      break;
    }
    result += " ";
    cursor = end + close.length;
  }
  return result;
}

function decodeHtmlEntitiesOnce(text: string): string {
  return text.replace(HTML_ENTITY_RE, (full, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const codePoint = Number.parseInt(entity.slice(2), 16);
      if (
        Number.isInteger(codePoint) &&
        codePoint > 0 &&
        codePoint <= 0x10ffff &&
        !(codePoint >= 0xd800 && codePoint <= 0xdfff)
      ) {
        return String.fromCodePoint(codePoint);
      }
      return full;
    }
    if (entity.startsWith("#")) {
      const codePoint = Number.parseInt(entity.slice(1), 10);
      if (
        Number.isInteger(codePoint) &&
        codePoint > 0 &&
        codePoint <= 0x10ffff &&
        !(codePoint >= 0xd800 && codePoint <= 0xdfff)
      ) {
        return String.fromCodePoint(codePoint);
      }
      return full;
    }
    return NAMED_HTML_ENTITIES.get(entity.toLowerCase()) ?? full;
  });
}

export interface SanitizeHtmlOptions {
  /** Optional DOM Window instance (for tests or custom environments using DOMPurify). */
  readonly window?: unknown;
}

export interface SanitizedHtmlResult {
  readonly html: string;
  readonly sanitizerUsed: "dompurify" | "fallback";
}

export interface SandboxedIframeConfig {
  readonly sandbox: "";
  readonly srcdoc: string;
  readonly csp: string;
  readonly referrerPolicy: "no-referrer";
}

interface PurifyHookData {
  attrName: string;
  attrValue: string;
  keepAttr: boolean;
}

interface DOMPurifyLike {
  sanitize(dirty: string, config?: Record<string, unknown>): string;
  addHook(hook: "uponSanitizeAttribute", cb: (node: unknown, data: PurifyHookData) => void): void;
  removeHook?(
    hook: "uponSanitizeAttribute",
    cb?: (node: unknown, data: PurifyHookData) => void,
  ): unknown;
}

function stripControls(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      continue;
    }
    out += value[i] ?? "";
  }
  return out.replace(WHITESPACE_RE, "");
}

export function isSafeLinkUrl(rawUrl: string): boolean {
  const normalized = stripControls(rawUrl);
  if (!normalized) {
    return false;
  }
  if (normalized.startsWith("#")) {
    return true;
  }
  if (normalized.startsWith("//")) {
    return false;
  }
  if (SCHEME_PREFIX_RE.test(normalized)) {
    return SAFE_LINK_SCHEME_RE.test(normalized);
  }
  // Reject relative paths starting with sneaky encoded schemes; allow plain local anchors/paths.
  return (
    !normalized.toLowerCase().includes("javascript:") &&
    !normalized.toLowerCase().includes("vbscript:")
  );
}

export function isSafeInlineImageSrc(rawSrc: string): boolean {
  const normalized = stripControls(rawSrc);
  if (!normalized) {
    return false;
  }
  if (ALLOWED_DATA_IMAGE_RE.test(normalized)) {
    return true;
  }
  return normalized.startsWith("blob:");
}

function isCssAtRuleStartChar(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || code === 0x2d;
}

/**
 * Strips CSS at-rules in linear time without backtracking regexes,
 * matching `/@[a-zA-Z-][^{;]*(?:\{[\s\S]*?\}|;|$)/gi`.
 */
function stripCssAtRules(input: string): string {
  const lastCloseBrace = input.lastIndexOf("}");
  let result = "";
  let cursor = 0;
  const len = input.length;

  while (cursor < len) {
    const start = input.indexOf("@", cursor);
    if (start === -1) {
      result += input.slice(cursor);
      break;
    }
    if (start + 1 >= len || !isCssAtRuleStartChar(input.charCodeAt(start + 1))) {
      result += input.slice(cursor, start + 1);
      cursor = start + 1;
      continue;
    }

    let delim = start + 2;
    while (delim < len) {
      const ch = input.charCodeAt(delim);
      if (ch === 0x7b /* { */ || ch === 0x3b /* ; */) {
        break;
      }
      delim += 1;
    }

    if (delim === len) {
      result += input.slice(cursor, start);
      cursor = len;
      break;
    }

    if (input.charCodeAt(delim) === 0x3b /* ; */) {
      result += input.slice(cursor, start);
      cursor = delim + 1;
      continue;
    }

    if (delim >= lastCloseBrace) {
      // No '}' exists after this '{', so neither this '@' nor any '@' in [start, delim)
      // can match a `{...}` block; emit through '{' intact to keep scanning O(n).
      result += input.slice(cursor, delim + 1);
      cursor = delim + 1;
      continue;
    }

    const closeBrace = input.indexOf("}", delim + 1);
    result += input.slice(cursor, start);
    cursor = closeBrace + 1;
  }

  return result;
}

function matchesAsciiCaseInsensitive(input: string, offset: number, needleLower: string): boolean {
  if (offset + needleLower.length > input.length) {
    return false;
  }
  for (let i = 0; i < needleLower.length; i += 1) {
    const code = input.charCodeAt(offset + i);
    const lower = code >= 0x41 && code <= 0x5a ? code + 32 : code;
    if (lower !== needleLower.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

/**
 * Strips `<!DOCTYPE ...>` declarations in linear time (ASCII case-insensitive)
 * without backtracking regexes, matching `/<!DOCTYPE[^>]*>/gi`.
 */
function stripDoctypes(input: string): string {
  const needle = "<!doctype";
  let result = "";
  let cursor = 0;

  while (cursor < input.length) {
    const start = input.indexOf("<", cursor);
    if (start === -1) {
      result += input.slice(cursor);
      break;
    }
    if (!matchesAsciiCaseInsensitive(input, start, needle)) {
      result += input.slice(cursor, start + 1);
      cursor = start + 1;
      continue;
    }
    const end = input.indexOf(">", start + needle.length);
    if (end === -1) {
      // No closing '>' exists from here to EOF, so no later <!DOCTYPE can match.
      result += input.slice(cursor);
      break;
    }
    result += input.slice(cursor, start);
    cursor = end + 1;
  }

  return result;
}

export function sanitizeCss(css: string): string {
  const withoutComments = stripComments(css, "/*", "*/");
  const withoutAtRules = stripCssAtRules(withoutComments);
  const kept: string[] = [];

  for (const part of withoutAtRules.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    if (trimmed.includes("\\") || trimmed.startsWith("@")) {
      continue;
    }
    if (DANGEROUS_CSS_DECLARATION_RE.test(trimmed)) {
      continue;
    }
    if (!trimmed.includes(":")) {
      continue;
    }
    kept.push(trimmed);
  }

  return kept.join("; ");
}

export function escapeHtmlText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function getDomWindow(explicitWindow?: unknown): unknown {
  if (explicitWindow) {
    return explicitWindow;
  }
  const maybeWindow = (globalThis as { window?: { document?: unknown } }).window;
  if (maybeWindow?.document) {
    return maybeWindow;
  }
  return undefined;
}

function sanitizeAttribute(
  tagName: string,
  attrName: string,
  attrValue: string,
): { keep: boolean; value: string } {
  const name = attrName.toLowerCase();
  if (name.startsWith("on")) {
    return { keep: false, value: "" };
  }
  if (name === "style") {
    const cleaned = sanitizeCss(attrValue);
    return cleaned.length > 0 ? { keep: true, value: cleaned } : { keep: false, value: "" };
  }
  if (name === "href") {
    if (tagName !== "a") {
      return { keep: false, value: "" };
    }
    return isSafeLinkUrl(attrValue)
      ? { keep: true, value: attrValue.trim() }
      : { keep: false, value: "" };
  }
  if (URL_RESOURCE_ATTRS.has(name)) {
    if (tagName === "img" && name === "src" && isSafeInlineImageSrc(attrValue)) {
      return { keep: true, value: attrValue.trim() };
    }
    // Block all external resource loads (http:, https:, //, etc.) and unsafe schemes.
    return { keep: false, value: "" };
  }
  if (
    name === "id" ||
    name === "class" ||
    name === "title" ||
    name === "alt" ||
    name === "lang" ||
    name === "dir"
  ) {
    return { keep: true, value: attrValue };
  }
  if (
    name === "colspan" ||
    name === "rowspan" ||
    name === "scope" ||
    name === "width" ||
    name === "height"
  ) {
    return { keep: true, value: attrValue };
  }
  if (name.startsWith("data-") || name.startsWith("aria-")) {
    return { keep: true, value: attrValue };
  }
  return { keep: false, value: "" };
}

function sanitizeWithDomPurify(rawHtml: string, win: unknown): string {
  const factory = createDOMPurify as unknown as (w: unknown) => DOMPurifyLike;
  const purifier = factory(win);
  const hook = (node: unknown, data: PurifyHookData) => {
    const tag =
      typeof node === "object" &&
      node !== null &&
      "nodeName" in node &&
      typeof (node as { nodeName?: unknown }).nodeName === "string"
        ? (node as { nodeName: string }).nodeName.toLowerCase()
        : "";
    const result = sanitizeAttribute(tag, data.attrName, data.attrValue);
    if (!result.keep) {
      data.keepAttr = false;
    } else {
      data.attrValue = result.value;
    }
  };
  purifier.addHook("uponSanitizeAttribute", hook);
  try {
    return purifier.sanitize(rawHtml, {
      FORBID_TAGS: [...FORBID_TAGS],
      ALLOW_UNKNOWN_PROTOCOLS: false,
      WHOLE_DOCUMENT: false,
    });
  } finally {
    purifier.removeHook?.("uponSanitizeAttribute", hook);
  }
}

const ATTR_TOKEN_RE =
  /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function sanitizeTagAttributes(tagName: string, rawAttrs: string): string {
  const kept: string[] = [];
  ATTR_TOKEN_RE.lastIndex = 0;
  let match = ATTR_TOKEN_RE.exec(rawAttrs);
  while (match !== null) {
    const attrName = match[1];
    if (attrName) {
      const attrValue = match[2] ?? match[3] ?? match[4] ?? "";
      const decision = sanitizeAttribute(tagName, attrName, attrValue);
      if (decision.keep) {
        kept.push(`${attrName.toLowerCase()}="${escapeHtmlAttribute(decision.value)}"`);
      }
    }
    match = ATTR_TOKEN_RE.exec(rawAttrs);
  }
  return kept.length > 0 ? ` ${kept.join(" ")}` : "";
}

function extractBodyIfFullDocument(html: string): string {
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html);
  return bodyMatch?.[1] ?? html;
}

function sanitizeWithFallback(rawHtml: string): string {
  let working = rawHtml;
  // Strip HTML comments and doctypes.
  working = stripComments(working, "<!--", "-->");
  working = stripDoctypes(working);

  // Drop blocked tags together with their inner contents.
  for (const tag of BLOCKED_TAGS_WITH_CONTENT) {
    const pairedRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "gi");
    working = working.replace(pairedRe, "");
    const selfClosingRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, "gi");
    working = working.replace(selfClosingRe, "");
  }

  working = extractBodyIfFullDocument(working);

  // Rewrite remaining tags strictly against ALLOWED_TAGS / FORBID_TAG_SET.
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)(\s[^<>]*)?(\/?)>/g;
  const sanitized = working.replace(
    tagRe,
    (_full, slash: string, rawName: string, rawAttrs?: string, selfClose?: string) => {
      const name = rawName.toLowerCase();
      if (FORBID_TAG_SET.has(name) || !ALLOWED_TAGS.has(name)) {
        return "";
      }
      if (name === "html" || name === "head" || name === "body") {
        return "";
      }
      if (slash === "/") {
        return `</${name}>`;
      }
      const attrs = rawAttrs ? sanitizeTagAttributes(name, rawAttrs) : "";
      const closing = selfClose === "/" ? " /" : "";
      return `<${name}${attrs}${closing}>`;
    },
  );

  return sanitized.trim();
}

export function sanitizeHtml(rawHtml: string, options?: SanitizeHtmlOptions): SanitizedHtmlResult {
  const win = getDomWindow(options?.window);
  if (win) {
    const cleaned = sanitizeWithDomPurify(rawHtml, win);
    return { html: cleaned, sanitizerUsed: "dompurify" };
  }
  return { html: sanitizeWithFallback(rawHtml), sanitizerUsed: "fallback" };
}

export function buildSandboxedSrcdoc(sanitizedBodyHtml: string, stylesCss?: string): string {
  const styleBlock = stylesCss ? `<style>${stylesCss}</style>` : "";
  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${HTML_CSP_CONTENT}">`,
    '<meta name="referrer" content="no-referrer">',
    styleBlock,
    "</head>",
    `<body>${sanitizedBodyHtml}</body>`,
    "</html>",
  ].join("");
}

export function buildSandboxedIframeConfig(
  sanitizedBodyHtml: string,
  stylesCss?: string,
): SandboxedIframeConfig {
  return {
    sandbox: HTML_IFRAME_SANDBOX,
    srcdoc: buildSandboxedSrcdoc(sanitizedBodyHtml, stylesCss),
    csp: HTML_CSP_CONTENT,
    referrerPolicy: "no-referrer",
  };
}

export function extractPlainText(sanitizedHtml: string): string {
  const stripped = sanitizedHtml.replace(BLOCK_TAG_NEWLINE_RE, "\n").replace(/<[^>]+>/g, " ");
  return decodeHtmlEntitiesOnce(stripped)
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
