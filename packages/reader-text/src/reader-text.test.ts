import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ReadableBinarySource } from "@lector/reader-core";
import { describe, expect, it, vi } from "vitest";
import {
  buildTextQuoteAnchor,
  decodeTextBytes,
  detectEncoding,
  findTextQuoteOffset,
  normalizeLineEndings,
} from "./encoding.js";
import {
  HtmlReaderEngine,
  detectHtmlReferenceLink,
  extractHtmlAnchorSnippet,
} from "./html-engine.js";
import { textCapabilities } from "./index.js";
import {
  HTML_CSP_CONTENT,
  HTML_IFRAME_SANDBOX,
  buildSandboxedIframeConfig,
  extractPlainText,
  isSafeLinkUrl,
  sanitizeCss,
  sanitizeHtml,
} from "./sanitize.js";
import { TxtReaderEngine, sliceTxtWindow, splitIntoChunks } from "./txt-engine.js";

const CORPUS_DIR = resolve(import.meta.dirname, "../../../fixtures/corpus");

function loadCorpusBytes(fileName: string): Uint8Array {
  return new Uint8Array(readFileSync(resolve(CORPUS_DIR, fileName)));
}

function makeSource(fileName: string, bytes: Uint8Array, mimeType?: string): ReadableBinarySource {
  return {
    fileName,
    byteLength: bytes.byteLength,
    ...(mimeType ? { mimeType } : {}),
    async readAll() {
      return bytes;
    },
    async readSlice(start: number, end: number) {
      return bytes.subarray(start, end);
    },
  };
}

describe("encoding helpers", () => {
  it("detects UTF-8 BOM, UTF-16LE BOM, UTF-16BE BOM, and plain UTF-8", () => {
    expect(detectEncoding(new Uint8Array([0xef, 0xbb, 0xbf, 0x41]))).toEqual({
      encoding: "utf-8",
      hasBom: true,
      bomLength: 3,
    });
    expect(detectEncoding(new Uint8Array([0xff, 0xfe, 0x41, 0x00]))).toEqual({
      encoding: "utf-16le",
      hasBom: true,
      bomLength: 2,
    });
    expect(detectEncoding(new Uint8Array([0xfe, 0xff, 0x00, 0x41]))).toEqual({
      encoding: "utf-16be",
      hasBom: true,
      bomLength: 2,
    });
    expect(detectEncoding(new Uint8Array([0x41, 0x42]))).toEqual({
      encoding: "utf-8",
      hasBom: false,
      bomLength: 0,
    });
  });

  it("normalizes CRLF and CR to LF", () => {
    expect(normalizeLineEndings("a\r\nb\rc\nd")).toBe("a\nb\nc\nd");
  });

  it("decodes UTF-16LE and UTF-16BE with BOM", () => {
    // "Hi" in UTF-16LE with BOM
    const le = new Uint8Array([0xff, 0xfe, 0x48, 0x00, 0x69, 0x00]);
    expect(decodeTextBytes(le)).toMatchObject({
      text: "Hi",
      encoding: "utf-16le",
      hasBom: true,
    });
    // "Hi" in UTF-16BE with BOM
    const be = new Uint8Array([0xfe, 0xff, 0x00, 0x48, 0x00, 0x69]);
    expect(decodeTextBytes(be)).toMatchObject({
      text: "Hi",
      encoding: "utf-16be",
      hasBom: true,
    });
  });

  it("decodes corpus txt-utf8-basic.txt and txt-utf8-bom-crlf-unicode.txt cleanly", () => {
    const basic = decodeTextBytes(loadCorpusBytes("txt-utf8-basic.txt"));
    expect(basic.encoding).toBe("utf-8");
    expect(basic.hasBom).toBe(false);
    expect(basic.text).toContain("Lector Synthetic Text Fixture");
    expect(basic.text).not.toContain("\r");

    const unicode = decodeTextBytes(loadCorpusBytes("txt-utf8-bom-crlf-unicode.txt"));
    expect(unicode.encoding).toBe("utf-8");
    expect(unicode.hasBom).toBe(true);
    expect(unicode.text).not.toContain("\uFEFF");
    expect(unicode.text).not.toContain("\r");
    // Contains Devanagari script and emoji
    expect(unicode.text).toMatch(/[\u0900-\u097F]/);
    expect(unicode.text).toMatch(/\p{Extended_Pictographic}/u);
  });

  it("builds and resolves TextQuoteAnchor round-trips", () => {
    const text = "alpha target beta gamma target delta";
    const secondStart = text.lastIndexOf("target");
    const quote = buildTextQuoteAnchor(text, secondStart, secondStart + 6, 8);
    expect(quote.exact).toBe("target");
    expect(quote.prefix).toBe("a gamma ");
    const resolved = findTextQuoteOffset(text, quote);
    expect(resolved).toEqual({ startOffset: secondStart, endOffset: secondStart + 6 });
  });

  it("rejects binary null-byte input disguised as text", () => {
    const binary = loadCorpusBytes("adv-binary-as.txt");
    expect(() => decodeTextBytes(binary)).toThrow(/encoding|binary/i);
  });
});

describe("capabilities", () => {
  it("declares zoom: false and toc: false for text/html", () => {
    expect(textCapabilities).toEqual({
      reflowable: true,
      pagination: false,
      fontAdjustment: true,
      themeAdjustment: true,
      textSelection: true,
      zoom: false,
      toc: false,
    });
  });
});

describe("TxtReaderEngine", () => {
  it("opens basic UTF-8 TXT, tracks progress/offset, and supports quote fallback", async () => {
    const engine = new TxtReaderEngine();
    const events: string[] = [];
    const unsubscribe = engine.subscribe((e) => events.push(e.type));

    await engine.open(makeSource("txt-utf8-basic.txt", loadCorpusBytes("txt-utf8-basic.txt")));
    expect(events).toContain("ready");
    expect(await engine.getProgress()).toBe(0);

    const loc0 = await engine.getCurrentLocation();
    expect(loc0?.format).toBe("txt");
    expect(loc0?.engine).toBe("reader-text-txt");

    const len = engine.getFullTextLength();
    const targetStart = Math.floor(len / 2);
    await engine.goTo({
      format: "txt",
      version: 1,
      payload: { kind: "txt", startOffset: targetStart, endOffset: targetStart + 10 },
    });
    const progress = await engine.getProgress();
    expect(progress).toBeGreaterThan(0.4);
    expect(progress).toBeLessThan(0.6);

    const locMid = await engine.getCurrentLocation();
    expect(locMid?.native.kind).toBe("txt");
    if (locMid?.native.kind === "txt") {
      expect(locMid.native.startOffset).toBe(targetStart);
      expect(locMid.quote?.exact.length).toBeGreaterThan(0);
    }

    // Quote fallback when offset is out of range
    await engine.goTo({
      format: "txt",
      version: 1,
      payload: {
        kind: "txt",
        startOffset: 999999,
        endOffset: 999999,
        textQuote: { exact: "Paragraph two" },
      },
    });
    const locQuote = await engine.getCurrentLocation();
    expect(locQuote?.quote?.exact).toBe("Paragraph two");

    // Presentation settings do not throw headless
    await engine.applyPresentation({
      theme: "sepia",
      fontFamily: "Georgia, serif",
      fontSize: 18,
      lineHeight: 1.6,
      margins: 24,
    });

    unsubscribe();
    await engine.close();
    expect(await engine.getCurrentLocation()).toBeNull();
    expect(await engine.getProgress()).toBeNull();
  });

  it("chunks large TXT files without unbounded windows", async () => {
    const chunkText = "0123456789abcdef\n".repeat(12_000); // ~204 KB
    const bytes = new TextEncoder().encode(chunkText);
    const engine = new TxtReaderEngine({ chunkSize: 4096, windowSize: 8192 });
    await engine.open(makeSource("large.txt", bytes));

    const win = engine.getChunkWindow(5000);
    expect(win.startOffset).toBe(5000);
    expect(win.text.length).toBe(8192);
    expect(win.totalLength).toBe(chunkText.length);

    const chunks = splitIntoChunks(chunkText, 4096);
    expect(chunks.length).toBeGreaterThan(40);
    expect(chunks[0]?.endOffset).toBe(4096);
    expect(sliceTxtWindow(chunkText, chunkText.length - 10, 4096).text.length).toBe(10);

    await engine.close();
  });
});

describe("HTML sanitization and sandbox wrapper", () => {
  it("strips dangerous tags, event handlers, javascript:/vbscript:/data: URLs, and external resources", () => {
    const xss = decodeTextBytes(loadCorpusBytes("adv-xss-script.html")).text;
    const result = sanitizeHtml(xss);

    expect(result.html).toContain("Harmless visible text.");
    expect(result.html).not.toMatch(/<script\b/i);
    expect(result.html).not.toMatch(/window\.__xss/i);
    expect(result.html).not.toMatch(/\bonerror\s*=/i);
    expect(result.html).not.toMatch(/javascript:/i);
    expect(result.html).not.toMatch(/<link\b/i);
    expect(result.html).not.toMatch(/example\.invalid/i);
    expect(result.sanitizerUsed === "dompurify" || result.sanitizerUsed === "fallback").toBe(true);
  });

  it("strips iframe, object, embed, form, and unsafe CSS constructs", () => {
    const dirty = [
      '<p style="color: red; background: url(https://evil.invalid/bg.png); width: expression(alert(1))">Keep</p>',
      '<iframe src="https://evil.invalid"></iframe>',
      '<object data="evil.swf"></object>',
      '<embed src="evil.swf">',
      '<form action="https://evil.invalid"><input name="x"></form>',
      '<a href="vbscript:msgbox(1)">Bad1</a>',
      '<a href="data:text/html,<script>alert(1)</script>">Bad2</a>',
      '<a href="https://example.com/safe">Good</a>',
    ].join("");
    const result = sanitizeHtml(dirty);
    expect(result.html).toContain("Keep");
    expect(result.html).toContain("color: red");
    expect(result.html).not.toMatch(/<iframe|<object|<embed|<form|<input/i);
    expect(result.html).not.toMatch(/url\(|expression\(|vbscript:|data:text\/html/i);
    expect(result.html).toContain("https://example.com/safe");
  });

  it("sanitizes CSS strings directly", () => {
    expect(sanitizeCss("@import url(https://evil.invalid/a.css); color: blue;")).not.toMatch(
      /@import|url\(/i,
    );
    expect(sanitizeCss("color: green; width: expression(1);")).toContain("color: green");
  });

  it("validates safe link URLs accurately", () => {
    expect(isSafeLinkUrl("#section-1")).toBe(true);
    expect(isSafeLinkUrl("https://example.org/book")).toBe(true);
    expect(isSafeLinkUrl("http://example.org/book")).toBe(true);
    expect(isSafeLinkUrl("mailto:reader@example.org")).toBe(true);
    expect(isSafeLinkUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeLinkUrl("  JaVaScRiPt:alert(1)")).toBe(false);
    expect(isSafeLinkUrl("vbscript:msgbox(1)")).toBe(false);
    expect(isSafeLinkUrl("data:text/html,hi")).toBe(false);
    expect(isSafeLinkUrl("file:///etc/passwd")).toBe(false);
  });

  it("builds strict empty-sandbox iframe config with restrictive CSP meta", () => {
    const config = buildSandboxedIframeConfig("<p>Hello</p>");
    expect(config.sandbox).toBe(HTML_IFRAME_SANDBOX);
    expect(config.sandbox).toBe("");
    expect(config.csp).toBe(HTML_CSP_CONTENT);
    expect(config.referrerPolicy).toBe("no-referrer");
    expect(config.srcdoc).toContain(`http-equiv="Content-Security-Policy"`);
    expect(config.srcdoc).toContain(
      "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:;",
    );
    expect(config.srcdoc).not.toContain("allow-scripts");
    expect(config.srcdoc).not.toContain("allow-same-origin");
    expect(config.srcdoc).not.toContain("allow-popups");
    expect(config.srcdoc).toContain("<p>Hello</p>");
  });
});

describe("HtmlReaderEngine", () => {
  it("keeps safe headings, paragraphs, lists, and anchors from html-basic.html", async () => {
    const onLinkClick = vi.fn();
    const engine = new HtmlReaderEngine({ onLinkClick });

    await engine.open(makeSource("html-basic.html", loadCorpusBytes("html-basic.html")));
    const html = engine.getSanitizedHtml();
    expect(html).toContain("<h1>Synthetic HTML Fixture</h1>");
    expect(html).toContain("<li>First item</li>");
    expect(html).toContain('<a href="#end">Jump to end</a>');

    const iframeConfig = engine.getIframeConfig();
    expect(iframeConfig?.sandbox).toBe("");
    expect(iframeConfig?.srcdoc).toContain(HTML_CSP_CONTENT);

    // Safe link click passes through allowlist callback
    expect(engine.handleLinkClick("#end")).toBe(true);
    expect(onLinkClick).toHaveBeenCalledWith("#end");

    // Unsafe link click blocked
    expect(engine.handleLinkClick("javascript:alert(1)")).toBe(false);
    expect(onLinkClick).toHaveBeenCalledTimes(1);

    // Anchor & quote navigation
    await engine.goTo({
      format: "html",
      version: 1,
      payload: {
        kind: "html",
        startOffset: 0,
        endOffset: 0,
        textQuote: { exact: "First item" },
      },
    });
    const loc = await engine.getCurrentLocation();
    expect(loc?.format).toBe("html");
    expect(loc?.engine).toBe("reader-text-html");
    expect(loc?.quote?.exact).toBe("First item");
    expect(loc?.progression).toBeGreaterThan(0);

    await engine.applyPresentation({ theme: "dark", fontSize: 17, lineHeight: 1.5, margins: 20 });
    expect(engine.getIframeConfig()?.srcdoc).toContain("font-size: 17px");
    expect(engine.getIframeConfig()?.srcdoc).toContain("background-color: #1A1B1E");

    await engine.applyPresentation({
      theme: "soft-sage",
      fontFamily: "Bad; url(https://evil.example)",
      measureCh: 68,
      letterSpacing: 0.03,
      textAlign: "left",
    });
    const htmlCssDoc = engine.getIframeConfig()?.srcdoc ?? "";
    expect(htmlCssDoc).toContain("background-color: #E6EDE4");
    expect(htmlCssDoc).toContain("color: #243028");
    expect(htmlCssDoc).toContain("max-width: 68ch");
    expect(htmlCssDoc).toContain("letter-spacing: 0.03em");
    expect(htmlCssDoc).toContain("text-align: left");
    expect(htmlCssDoc).not.toContain("evil.example");

    await engine.close();
    expect(engine.getIframeConfig()).toBeNull();
  });

  it("applies canonical themes and rejects injected fontFamily on TxtReaderEngine", async () => {
    const style: Record<string, string> = {};
    const container = { textContent: null as string | null, style };
    const engine = new TxtReaderEngine({ container });
    await engine.open(makeSource("txt-utf8-basic.txt", loadCorpusBytes("txt-utf8-basic.txt")));

    await engine.applyPresentation({
      theme: "matte-charcoal",
      fontFamily: "Literata",
      measureCh: 64,
      letterSpacing: 0.01,
      textAlign: "justify",
    });
    expect(style.backgroundColor).toBe("#1A1B1E");
    expect(style.color).toBe("#CFCBC3");
    expect(style.fontFamily).toBe('"Literata"');
    expect(style.maxWidth).toBe("64ch");
    expect(style.letterSpacing).toBe("0.01em");
    expect(style.textAlign).toBe("justify");

    await engine.applyPresentation({ fontFamily: "Bad; url(https://evil.example)" });
    expect(style.fontFamily).toBe('"Literata"');

    await engine.close();
  });

  it("sanitizes adv-xss-script.html safely", async () => {
    const engine = new HtmlReaderEngine();
    await engine.open(makeSource("adv-xss-script.html", loadCorpusBytes("adv-xss-script.html")));
    const html = engine.getSanitizedHtml();
    expect(html).toContain("Harmless visible text.");
    expect(html).not.toMatch(/<script|onerror|javascript:|example\.invalid/i);
    expect(engine.getIframeConfig()?.sandbox).toBe("");
    await engine.close();
  });

  it("exposes Kindle location and word metrics for TXT and HTML engines", async () => {
    const txtContent = `${"hello world ".repeat(50)}café end`;
    const txtBytes = new TextEncoder().encode(txtContent);
    const txtEngine = new TxtReaderEngine();
    await txtEngine.open(makeSource("sample.txt", txtBytes, "text/plain"));

    const txtIndex = txtEngine.getMetricsIndex();
    expect(txtIndex).not.toBeNull();
    expect(txtIndex?.totalBytes).toBe(txtBytes.byteLength);
    expect(txtIndex?.totalLocations).toBe(Math.floor((txtBytes.byteLength * 2) / 300) + 1);
    expect(txtIndex?.totalWords).toBe(102);

    await txtEngine.goTo({
      format: "txt",
      version: 1,
      payload: { kind: "txt", startOffset: 300, endOffset: 305 },
    });
    const txtLoc = await txtEngine.getCurrentLocation();
    const txtMetrics = txtLoc ? txtEngine.getPositionMetrics(txtLoc) : null;
    expect(txtMetrics?.location).toBe(3); // byte 300 -> floor(600/300)+1 = 3
    expect(txtMetrics?.bookWordsRemaining).toBeLessThan(102);
    expect(txtMetrics?.bookWordsRemaining).toBeGreaterThan(0);
    await txtEngine.close();
    expect(txtEngine.getMetricsIndex()).toBeNull();

    const htmlContent = `<p>${"alpha beta gamma ".repeat(40)}</p>`;
    const htmlBytes = new TextEncoder().encode(htmlContent);
    const htmlEngine = new HtmlReaderEngine();
    await htmlEngine.open(makeSource("sample.html", htmlBytes, "text/html"));
    const htmlIndex = htmlEngine.getMetricsIndex();
    expect(htmlIndex).not.toBeNull();
    expect(htmlIndex?.totalWords).toBe(120);
    expect(htmlIndex?.totalLocations).toBeGreaterThanOrEqual(1);
    const htmlLoc = await htmlEngine.getCurrentLocation();
    const htmlMetrics = htmlLoc ? htmlEngine.getPositionMetrics(htmlLoc) : null;
    expect(htmlMetrics?.location).toBe(1);
    expect(htmlMetrics?.bookWordsRemaining).toBe(120);
    await htmlEngine.close();
    expect(htmlEngine.getMetricsIndex()).toBeNull();
  });
});

describe("audit regression fixes", () => {
  it("falls back to windows-1252 when UTF-8 strict decode fails without null bytes", () => {
    // "café — hi" in Windows-1252: 0xe9 = é, 0x97 = —
    const bytes = new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x20, 0x97, 0x20, 0x68, 0x69]);
    const decoded = decodeTextBytes(bytes);
    expect(decoded.encoding).toBe("windows-1252");
    expect(decoded.text).toBe("café — hi");
  });

  it("blocks CSS backslash escapes and @-rules including @font-face", () => {
    const dirty =
      "@font-face { font-family: x; src: url(https://evil.invalid); } @import url(a.css); color: \\72 ed; font-size: 16px;";
    const cleaned = sanitizeCss(dirty);
    expect(cleaned).not.toMatch(/@font-face|@import|\\|url\(/i);
    expect(cleaned).toBe("font-size: 16px");
  });

  it("emits newlines on block tags in extractPlainText", () => {
    const text = extractPlainText("<h1>Title</h1><p>First<br/>Line</p><p>Second</p>");
    expect(text).toBe("Title\n\nFirst\nLine\n\nSecond");
  });

  it("strips CSS and HTML comments linearly without ReDoS or re-formed openers", () => {
    const cssRedos = `color: red; /*${"a/*".repeat(20_000)}`;
    const cssStart = performance.now();
    const cleanedCss = sanitizeCss(cssRedos);
    expect(performance.now() - cssStart).toBeLessThan(200);
    expect(cleanedCss).toBe("color: red");
    expect(sanitizeCss("color: red; / /*x*/ * font-size: 16px;")).not.toContain("/*");
    expect(sanitizeCss("/* drop */ color: blue; /* inner */ font-size: 14px;")).toBe(
      "color: blue; font-size: 14px",
    );

    const htmlRedos = `<p>ok</p><!--${"<!--".repeat(20_000)}`;
    const htmlStart = performance.now();
    const cleanedHtml = sanitizeHtml(htmlRedos).html;
    expect(performance.now() - htmlStart).toBeLessThan(200);
    expect(cleanedHtml).toBe("<p>ok</p>");

    const nestedComment = sanitizeHtml("<p>a</p><!<!--x-->--<p>b</p>").html;
    expect(nestedComment).not.toContain("<!--");
    expect(nestedComment).toContain("<p>a</p>");
    expect(nestedComment).toContain("<p>b</p>");

    const normalComment = sanitizeHtml("<p>before</p><!-- secret --><p>after</p>").html;
    expect(normalComment).not.toContain("secret");
    expect(normalComment).not.toContain("<!--");
    expect(normalComment).toContain("<p>before</p>");
    expect(normalComment).toContain("<p>after</p>");
  });

  it("strips CSS at-rules linearly without ReDoS on repeated '@-' or '@-{{' inputs", () => {
    const startDash = performance.now();
    expect(sanitizeCss("@-".repeat(20_000))).toBe("");
    expect(performance.now() - startDash).toBeLessThan(200);

    const startOpenBrace = performance.now();
    expect(sanitizeCss(`${"@-{{".repeat(20_000)}; color: red;`)).toBe("color: red");
    expect(performance.now() - startOpenBrace).toBeLessThan(200);

    const startTrailingBrace = performance.now();
    expect(sanitizeCss(`${"@-".repeat(20_000)}{`)).toBe("");
    expect(performance.now() - startTrailingBrace).toBeLessThan(200);

    expect(
      sanitizeCss("@import url(https://evil.invalid/a.css); color: blue; font-size: 16px;"),
    ).toBe("color: blue; font-size: 16px");
    expect(sanitizeCss("@media screen { color: red; } font-size: 14px;")).toBe("font-size: 14px");
    expect(sanitizeCss('color: green; @charset "utf-8"; font-weight: bold;')).toBe(
      "color: green; font-weight: bold",
    );
    expect(sanitizeCss("color: red; @trailing")).toBe("color: red");
    expect(sanitizeCss("@a { @b; color: red; font-size: 12px;")).toBe("font-size: 12px");
  });

  it("strips HTML doctypes linearly without ReDoS on repeated '<!doctype' inputs", () => {
    const unclosed = "<!doctype".repeat(20_000);
    const startUnclosed = performance.now();
    const unclosedResult = sanitizeHtml(unclosed);
    expect(performance.now() - startUnclosed).toBeLessThan(200);
    expect(unclosedResult.sanitizerUsed).toBe("fallback");
    expect(unclosedResult.html).toBe(unclosed);

    const mixed = `<p>ok</p>${unclosed}`;
    const startMixed = performance.now();
    const mixedResult = sanitizeHtml(mixed);
    expect(performance.now() - startMixed).toBeLessThan(200);
    expect(mixedResult.sanitizerUsed).toBe("fallback");
    expect(mixedResult.html).toContain("<p>ok</p>");

    expect(sanitizeHtml("<!DOCTYPE html><p>Hello</p>").html).toBe("<p>Hello</p>");
    expect(
      sanitizeHtml('<!doctype html PUBLIC "-//W3C//DTD HTML 4.01//EN"><p>World</p>').html,
    ).toBe("<p>World</p>");
    expect(sanitizeHtml("<!doctype html><!DOCTYPE xml><p>Two</p>").html).toBe("<p>Two</p>");
    // Ensures ASCII case-insensitive matching does not drift indices on length-changing Unicode (İ).
    expect(sanitizeHtml("İ<!DoCtYpE html><p>Unicode</p>").html).toBe("İ<p>Unicode</p>");
  });

  it("decodes HTML entities in a single pass without double-unescaping", () => {
    expect(extractPlainText("<p>&amp;lt;script&amp;gt;</p>")).toBe("&lt;script&gt;");
    expect(extractPlainText("<p>&amp;#60; &amp;#x3c; &amp;amp;</p>")).toBe("&#60; &#x3c; &amp;");
    expect(extractPlainText("<p>&lt;b&gt;&quot;hi&quot;&nbsp;&#39;yo&#39;&apos;!&apos;</p>")).toBe(
      `<b>"hi" 'yo''!'`,
    );
    expect(extractPlainText("<p>&#60;&#x3E;&unknown;&constructor;</p>")).toBe(
      "<>&unknown;&constructor;",
    );
    expect(extractPlainText("<p>&#0; &#x110000; &#xD800;</p>")).toBe("&#0; &#x110000; &#xD800;");
  });

  it("snaps splitIntoChunks and sliceTxtWindow boundaries off UTF-16 low surrogates", () => {
    const text = "ab😀cd"; // '😀' is at indices 2 (high) and 3 (low)
    const chunks = splitIntoChunks(text, 3);
    expect(chunks.map((c) => c.text)).toEqual(["ab", "😀c", "d"]);
    for (const chunk of chunks) {
      const firstCode = chunk.text.charCodeAt(0);
      expect(firstCode >= 0xdc00 && firstCode <= 0xdfff).toBe(false);
    }

    const win = sliceTxtWindow(text, 3, 2);
    expect(win.startOffset).toBe(2);
    expect(win.text).toBe("😀");
  });

  it("re-locates stale textQuote in TxtReaderEngine.goTo()", async () => {
    const text = "preamble moved target phrase trailing";
    const engine = new TxtReaderEngine();
    await engine.open(makeSource("stale.txt", new TextEncoder().encode(text)));

    await engine.goTo({
      format: "txt",
      version: 1,
      payload: {
        kind: "txt",
        startOffset: 0,
        endOffset: 6,
        textQuote: { exact: "target" },
      },
    });
    const loc = await engine.getCurrentLocation();
    expect(loc?.native.kind).toBe("txt");
    if (loc?.native.kind === "txt") {
      expect(loc.native.startOffset).toBe(text.indexOf("target"));
      expect(loc.quote?.exact).toBe("target");
    }
    await engine.close();
  });

  it("uses exact DOM Range offsets for repeated phrases in TxtReaderEngine.readSelection()", async () => {
    const fullText = "foo bar foo baz";
    const listeners = new Map<string, Array<(event?: unknown) => void>>();
    const textNode = { nodeType: 3, textContent: fullText };
    const attrs = new Map<string, string>();
    const container = {
      textContent: fullText,
      childNodes: [textNode],
      setAttribute(name: string, value: string) {
        attrs.set(name, value);
      },
      getAttribute(name: string) {
        return attrs.get(name) ?? null;
      },
      addEventListener(type: string, listener: (event?: unknown) => void) {
        const list = listeners.get(type) ?? [];
        list.push(listener);
        listeners.set(type, list);
      },
      removeEventListener() {},
      contains(node: unknown) {
        return node === textNode;
      },
      ownerDocument: {
        getSelection() {
          return {
            isCollapsed: false,
            rangeCount: 1,
            toString: () => "foo",
            getRangeAt: () => ({
              startContainer: textNode,
              startOffset: 8,
              endContainer: textNode,
              endOffset: 11,
            }),
          };
        },
      },
    };

    const engine = new TxtReaderEngine({ container });
    await engine.open(makeSource("repeat.txt", new TextEncoder().encode(fullText)));
    for (const cb of listeners.get("mouseup") ?? []) {
      cb();
    }
    const selection = await engine.getSelection();
    expect(selection?.locator.native.kind).toBe("txt");
    if (selection?.locator.native.kind === "txt") {
      expect(selection.locator.native.startOffset).toBe(8);
      expect(selection.locator.native.endOffset).toBe(11);
    }
    await engine.close();
  });

  it("resets decorations and lastWindowStart on TxtReaderEngine.close() and preserves chunk count", async () => {
    const firstText = "0123456789".repeat(5);
    const engine = new TxtReaderEngine({ chunkSize: 16, windowSize: 20 });
    const container = {
      textContent: null as string | null,
      style: {} as Record<string, string>,
      scrollTop: 42,
      setAttribute() {},
      getAttribute() {
        return "0";
      },
    };
    const engineWithDom = new TxtReaderEngine({ container, chunkSize: 16, windowSize: 20 });
    await engineWithDom.open(makeSource("a.txt", new TextEncoder().encode(firstText)));
    expect(engineWithDom.getChunkCount()).toBe(Math.ceil(firstText.length / 16));
    expect(container.style.whiteSpace).toBe("pre-wrap");
    expect(container.style.overflowWrap).toBe("break-word");

    await engineWithDom.applyDecorations([
      {
        id: "hl-1",
        kind: "highlight",
        color: "yellow",
        anchor: {
          format: "txt",
          version: 1,
          payload: { kind: "txt", startOffset: 2, endOffset: 6 },
        },
      },
    ]);
    await engineWithDom.goTo({
      format: "txt",
      version: 1,
      payload: { kind: "txt", startOffset: 10, endOffset: 12 },
    });
    await engineWithDom.close();

    // After reopen, closed decorations & lastWindowStart must be cleared.
    await engineWithDom.open(makeSource("b.txt", new TextEncoder().encode("short second book")));
    expect((engineWithDom as unknown as { decorations: readonly unknown[] }).decorations).toEqual(
      [],
    );
    expect((engineWithDom as unknown as { lastWindowStart: number }).lastWindowStart).toBe(0);
    await engineWithDom.close();
    await engine.close();
  });

  it("updates HtmlReaderEngine <style> in place, adds overflow guards, and scrolls on goTo()", async () => {
    const styleEl = { textContent: "" };
    const scrollTo = vi.fn();
    let createCount = 0;
    const iframe = {
      attrs: new Map<string, string>(),
      setAttribute(name: string, value: string) {
        this.attrs.set(name, value);
      },
      contentDocument: {
        querySelector(selector: string) {
          return selector === "style" ? styleEl : null;
        },
        scrollingElement: { scrollTop: 0, scrollHeight: 1000, clientHeight: 200 },
      },
      contentWindow: { scrollTo },
    };
    const container = {
      innerHTML: "",
      appendChild: vi.fn(),
      ownerDocument: {
        createElement() {
          createCount += 1;
          return iframe;
        },
      },
    };

    const engine = new HtmlReaderEngine({ container });
    const html = `<p>${"alpha ".repeat(100)}</p>`;
    await engine.open(makeSource("book.html", new TextEncoder().encode(html)));
    expect(createCount).toBe(1);

    await engine.applyPresentation({ theme: "dark", fontSize: 20 });
    expect(createCount).toBe(1);
    expect(styleEl.textContent).toContain("overflow-wrap: anywhere");
    expect(styleEl.textContent).toContain("pre, table { max-width: 100%; overflow-x: auto; }");
    expect(styleEl.textContent).toContain("img, svg { max-width: 100%; height: auto; }");
    expect(styleEl.textContent).toContain("font-size: 20px");

    const len = engine.getMetricsIndex()?.totalBytes ?? 0;
    await engine.goTo({
      format: "html",
      version: 1,
      payload: { kind: "html", startOffset: Math.floor(len / 2), endOffset: Math.floor(len / 2) },
    });
    expect(scrollTo).toHaveBeenCalledWith(
      expect.objectContaining({ behavior: "auto", top: expect.any(Number) }),
    );
    const firstScrollArg = scrollTo.mock.calls[0]?.[0] as { top: number } | undefined;
    expect(firstScrollArg?.top ?? 0).toBeGreaterThan(0);
    await engine.close();
  });

  it("restores scroll progress when HtmlReaderEngine.applyPresentation recreates the iframe", async () => {
    const iframes: Array<{
      attrs: Map<string, string>;
      scrollTo: ReturnType<typeof vi.fn>;
      listeners: Map<string, Array<() => void>>;
      setAttribute(name: string, value: string): void;
      addEventListener(type: string, listener: () => void): void;
      contentDocument: {
        querySelector(): null;
        scrollingElement: { scrollTop: number; scrollHeight: number; clientHeight: number };
      };
      contentWindow: { scrollTo: ReturnType<typeof vi.fn> };
    }> = [];
    const container = {
      innerHTML: "",
      appendChild: vi.fn(),
      ownerDocument: {
        createElement() {
          const scrollTo = vi.fn();
          const listeners = new Map<string, Array<() => void>>();
          const frame = {
            attrs: new Map<string, string>(),
            scrollTo,
            listeners,
            setAttribute(name: string, value: string) {
              this.attrs.set(name, value);
            },
            addEventListener(type: string, listener: () => void) {
              const list = this.listeners.get(type) ?? [];
              list.push(listener);
              this.listeners.set(type, list);
            },
            contentDocument: {
              querySelector() {
                return null;
              },
              scrollingElement: { scrollTop: 0, scrollHeight: 1000, clientHeight: 200 },
            },
            contentWindow: { scrollTo },
          };
          iframes.push(frame);
          return frame;
        },
      },
    };
    const engine = new HtmlReaderEngine({ container });
    const html = `<p>${"alpha ".repeat(100)}</p>`;
    await engine.open(makeSource("book.html", new TextEncoder().encode(html)));
    const len = engine.getMetricsIndex()?.totalBytes ?? 0;

    await engine.goTo({
      format: "html",
      version: 1,
      payload: { kind: "html", startOffset: Math.floor(len / 2), endOffset: Math.floor(len / 2) },
    });
    expect(iframes).toHaveLength(1);

    // No <style> element accessible -> forces iframe recreation via refreshIframe()
    await engine.applyPresentation({ theme: "dark", fontSize: 22 });
    expect(iframes).toHaveLength(2);
    const refreshed = iframes[1];
    expect(refreshed).toBeDefined();
    for (const cb of refreshed?.listeners.get("load") ?? []) {
      cb();
    }
    expect(refreshed?.scrollTo).toHaveBeenCalledWith(
      expect.objectContaining({ behavior: "auto", top: expect.any(Number) }),
    );
    const restoredTop = (refreshed?.scrollTo.mock.calls[0]?.[0] as { top: number } | undefined)
      ?.top;
    expect(restoredTop ?? 0).toBeGreaterThan(0);
    await engine.close();
  });

  it("treats scroll layout as 1-column in HtmlReaderEngine and TxtReaderEngine applyPresentation", async () => {
    const htmlEngine = new HtmlReaderEngine();
    await htmlEngine.open(
      makeSource("scroll.html", new TextEncoder().encode("<p>Hello world</p>")),
    );
    await htmlEngine.applyPresentation({
      layout: "scroll",
      columnCount: 2,
      margins: 24,
      measureCh: 60,
    });
    const htmlSrcdoc = htmlEngine.getIframeConfig()?.srcdoc ?? "";
    expect(htmlSrcdoc).not.toContain("column-count: 2");
    expect(htmlSrcdoc).toContain("padding: 24px");
    expect(htmlSrcdoc).toContain("max-width: 60ch");
    await htmlEngine.close();

    const style: Record<string, string> = {};
    const txtEngine = new TxtReaderEngine({ container: { textContent: null, style } });
    await txtEngine.open(makeSource("scroll.txt", new TextEncoder().encode("Hello world")));
    await txtEngine.applyPresentation({
      layout: "scroll",
      columnCount: 2,
      margins: 24,
      measureCh: 60,
    });
    expect(style.columnCount).toBe("");
    expect(style.columnGap).toBe("");
    expect(style.padding).toBe("24px");
    expect(style.maxWidth).toBe("60ch");
    await txtEngine.close();
  });

  it("HtmlReaderEngine.getReadableContent returns plain text starting at current offset even for opaque-origin iframe", async () => {
    const engine = new HtmlReaderEngine();
    await engine.open(
      makeSource(
        "story.html",
        new TextEncoder().encode("<p>First sentence.</p><p>Second sentence.</p>"),
      ),
    );
    const full = await (
      engine as unknown as {
        getReadableContent(): Promise<{ kind: string; text?: string } | null>;
      }
    ).getReadableContent();
    expect(full?.kind).toBe("text");
    expect(full?.text).toContain("First sentence.");
    expect(full?.text).toContain("Second sentence.");

    await engine.close();
    const afterClose = await (
      engine as unknown as { getReadableContent(): Promise<unknown> }
    ).getReadableContent();
    expect(afterClose).toBeNull();
  });

  it("TxtReaderEngine.getReadableContent returns dom handle when mounted and text fallback when headless", async () => {
    const headless = new TxtReaderEngine();
    await headless.open(makeSource("h.txt", new TextEncoder().encode("Headless book text.")));
    const headlessContent = await (
      headless as unknown as {
        getReadableContent(): Promise<{
          kind: string;
          text?: string;
          doc?: unknown;
          root?: unknown;
        } | null>;
      }
    ).getReadableContent();
    expect(headlessContent).toEqual({ kind: "text", text: "Headless book text." });
    await headless.close();

    const fakeDoc = { createRange: () => ({}) };
    const container = {
      ownerDocument: fakeDoc,
      innerHTML: "",
      textContent: "Mounted book text.",
      appendChild: vi.fn(),
    };
    const mounted = new TxtReaderEngine({
      container: container as unknown as NonNullable<
        NonNullable<ConstructorParameters<typeof TxtReaderEngine>[0]>["container"]
      >,
    });
    await mounted.open(makeSource("m.txt", new TextEncoder().encode("Mounted book text.")));
    const mountedContent = await (
      mounted as unknown as {
        getReadableContent(): Promise<{ kind: string; doc?: unknown; root?: unknown } | null>;
      }
    ).getReadableContent();
    expect(mountedContent).toEqual({ kind: "dom", doc: fakeDoc, root: container });
    await mounted.close();
  });

  it("detects internal footnote anchors and emits referenceclick with sanitized snippet", async () => {
    const html = `<html><body><p>Body text<sup id="ref1"><a href="#fn1" role="doc-noteref">1</a></sup>.</p><aside id="fn1"><strong>Note:</strong> <em>Sanitized</em> text <script>alert(1)</script>for footnote one.</aside></body></html>`;
    const onLinkClick = vi.fn();
    const engine = new HtmlReaderEngine({ onLinkClick });
    await engine.open(makeSource("notes.html", new TextEncoder().encode(html), "text/html"));

    const events: Array<{ type: string; reference?: unknown }> = [];
    engine.subscribe((e) => events.push(e as { type: string; reference?: unknown }));

    const handled = engine.handleLinkClick(
      "#fn1",
      { role: "doc-noteref", text: "1" },
      {
        top: 100,
        left: 200,
        width: 12,
        height: 16,
      },
    );
    expect(handled).toBe(true);
    expect(onLinkClick).not.toHaveBeenCalled();
    const refEvent = events.find((e) => e.type === "referenceclick") as
      | {
          type: "referenceclick";
          reference: { label: string; snippet: string; kind?: string; targetHref?: string };
        }
      | undefined;
    expect(refEvent?.reference.label).toBe("1");
    expect(refEvent?.reference.kind).toBe("footnote");
    expect(refEvent?.reference.targetHref).toBe("#fn1");
    expect(refEvent?.reference.snippet).toContain("Note:");
    expect(refEvent?.reference.snippet).not.toMatch(/<script/i);

    // Non-footnote internal link falls through to onLinkClick
    expect(engine.handleLinkClick("#chapter-2", { text: "Chapter 2" })).toBe(true);
    expect(onLinkClick).toHaveBeenCalledWith("#chapter-2");

    expect(detectHtmlReferenceLink("#bib2", { className: "citation" }).kind).toBe("citation");
    expect(extractHtmlAnchorSnippet('<div id="n1">Hello <b>world</b></div>', "n1")).toBe(
      "Hello world",
    );
    await engine.close();
  });

  it("matches HTML fragment references linearly without ReDoS (CS#25)", () => {
    const startEn = performance.now();
    const enPathological = `#en0${"0".repeat(50_000)}`;
    expect(detectHtmlReferenceLink(enPathological)).toEqual({
      isReference: true,
      kind: "endnote",
      fragment: enPathological.slice(1),
    });
    expect(detectHtmlReferenceLink(`${enPathological}!`)).toEqual({
      isReference: true,
      kind: "endnote",
      fragment: `${enPathological.slice(1)}!`,
    });
    expect(performance.now() - startEn).toBeLessThan(200);

    // Directly exercise matchesHtmlFragmentRef on non-matching long digit runs.
    const startScanner = performance.now();
    for (const prefix of ["fn", "note", "ref", "nt", "en:"]) {
      const longValid = `#${prefix}0${"0".repeat(50_000)}`;
      expect(detectHtmlReferenceLink(longValid)).toEqual({
        isReference: true,
        kind: "footnote",
        fragment: longValid.slice(1),
      });
      expect(detectHtmlReferenceLink(`${longValid}!`).isReference).toBe(false);
    }
    expect(detectHtmlReferenceLink(`#ftn0${"0".repeat(50_000)}!`).kind).toBe("footnote");
    expect(performance.now() - startScanner).toBeLessThan(200);

    // Valid fragment refs preserving exact matching behavior.
    const footnoteFrags = [
      "#fn1",
      "#FN-42a_b",
      "#footnote.12",
      "#note:3",
      "#ref99-x",
      "#ftn2",
      "#nt1",
      "#en:1",
    ];
    for (const frag of footnoteFrags) {
      expect(detectHtmlReferenceLink(frag)).toEqual({
        isReference: true,
        kind: "footnote",
        fragment: frag.slice(1),
      });
    }
    expect(detectHtmlReferenceLink("#endnote1").kind).toBe("endnote");
    expect(detectHtmlReferenceLink("#edn-3").kind).toBe("endnote");
    expect(detectHtmlReferenceLink("#en1").kind).toBe("endnote");
    expect(detectHtmlReferenceLink("#bib2").kind).toBe("citation");
    expect(detectHtmlReferenceLink("#cite1").kind).toBe("citation");

    // Invalid fragment refs.
    const invalidFrags = [
      "#",
      "fn1",
      "#chapter-2",
      "#fn",
      "#fn-",
      "#fn--1",
      "#fn1!",
      "#fn1/extra",
      "#end1",
      "#notes1",
      "#İfn1",
    ];
    for (const frag of invalidFrags) {
      expect(detectHtmlReferenceLink(frag).isReference).toBe(false);
    }
  });
});
