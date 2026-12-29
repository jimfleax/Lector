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
import { HtmlReaderEngine } from "./html-engine.js";
import { textCapabilities } from "./index.js";
import {
  HTML_CSP_CONTENT,
  HTML_IFRAME_SANDBOX,
  buildSandboxedIframeConfig,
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
