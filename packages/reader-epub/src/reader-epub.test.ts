import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  ImportValidationError,
  type ReadableBinarySource,
  type ReaderEvent,
} from "@lector/reader-core";
import { describe, expect, it, vi } from "vitest";
import { detectEpubReferenceLink, extractFootnoteSnippetFromHtml } from "./epub-engine.js";
import {
  EPUB_CSP_CONTENT,
  epubCapabilities,
  expandXmlSelfClosingTags,
  FoliateEpubEngine,
  loadValidatedEpubArchive,
  resolvePaginatorLayoutAttrs,
  sanitizeEpubXhtml,
} from "./index.js";

const CORPUS_DIR = resolve(import.meta.dirname, "../../../fixtures/corpus");

function loadFixtureSource(fileName: string): ReadableBinarySource {
  const buf = readFileSync(resolve(CORPUS_DIR, fileName));
  const bytes = new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  return {
    fileName,
    byteLength: bytes.byteLength,
    mimeType: "application/epub+zip",
    async readAll() {
      return bytes;
    },
  };
}

describe("@lector/reader-epub — validated fflate loader & sanitizer", () => {
  it("parses EPUB3 reflowable fixture with nested nav.xhtml TOC", async () => {
    const archive = await loadValidatedEpubArchive(
      loadFixtureSource("epub3-reflow-nested-toc.epub"),
    );
    expect(archive.metadata.layout).toBe("reflowable");
    expect(archive.isFixedLayout).toBe(false);
    expect(archive.spine.length).toBeGreaterThanOrEqual(2);
    expect(archive.toc.length).toBeGreaterThanOrEqual(1);
    const hasNested = archive.toc.some((item) => (item.children?.length ?? 0) > 0);
    expect(hasNested).toBe(true);
    expect(archive.contentFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(archive.parseMs).toBeGreaterThanOrEqual(0);
    console.info(`[perf-baseline] epub3-reflow-nested-toc open/parse: ${archive.parseMs}ms`);
    archive.revokeAll();
  });

  it("parses EPUB2 minimal fixture using NCX TOC", async () => {
    const archive = await loadValidatedEpubArchive(loadFixtureSource("epub2-minimal.epub"));
    expect(archive.metadata.layout).toBe("reflowable");
    expect(archive.spine.length).toBeGreaterThanOrEqual(1);
    expect(archive.toc.length).toBeGreaterThanOrEqual(1);
    expect(archive.toc[0]?.label.length).toBeGreaterThan(0);
    console.info(`[perf-baseline] epub2-minimal open/parse: ${archive.parseMs}ms`);
    archive.revokeAll();
  });

  it("detects EPUB3 fixed-layout (pre-paginated) metadata", async () => {
    const archive = await loadValidatedEpubArchive(loadFixtureSource("epub3-fixed-layout.epub"));
    expect(archive.metadata.layout).toBe("pre-paginated");
    expect(archive.isFixedLayout).toBe(true);
    console.info(`[perf-baseline] epub3-fixed-layout open/parse: ${archive.parseMs}ms`);
    archive.revokeAll();
  });

  it("strips scripts, event handlers, and external URLs from adv-xss-script.epub", async () => {
    const archive = await loadValidatedEpubArchive(loadFixtureSource("adv-xss-script.epub"));
    for (const item of archive.spine) {
      expect(item.sanitizedHtml).not.toMatch(/<script\b/i);
      expect(item.sanitizedHtml).not.toMatch(/\bonload\s*=/i);
      expect(item.sanitizedHtml).not.toMatch(/\bonerror\s*=/i);
      expect(item.sanitizedHtml).not.toMatch(/javascript:/i);
      expect(item.sanitizedHtml).not.toMatch(
        /\b(?:src|href|poster|data)\s*=\s*["'](?:https?:|\/\/)/i,
      );
      expect(item.sanitizedHtml).not.toMatch(/evil\.|example\./i);
      expect(item.sanitizedHtml).toContain(EPUB_CSP_CONTENT);
    }
    const jsBlob = await archive.loadBlob("OEBPS/evil.js", "application/javascript");
    expect(jsBlob).toBeNull();
    archive.revokeAll();
  });

  it("sanitizeEpubXhtml removes dangerous tags, inline handlers, javascript:, and unsafe CSS", () => {
    const dirty = `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="script-src 'unsafe-inline'"><link rel="stylesheet" href="https://evil.example/a.css"></head><body onload="alert(1)"><script>window.__xss=1</script><p style="background:url(https://evil.example/x.png)" onclick="evil()">Hello</p><a href="javascript:alert(2)">Bad</a><iframe src="https://evil.example"></iframe></body></html>`;
    const result = sanitizeEpubXhtml(dirty);
    expect(result.html).not.toMatch(/<script\b/i);
    expect(result.html).not.toMatch(/<iframe\b/i);
    expect(result.html).not.toMatch(/<link\b/i);
    expect(result.html).not.toMatch(/\bonload\s*=/i);
    expect(result.html).not.toMatch(/\bonclick\s*=/i);
    expect(result.html).not.toMatch(/javascript:/i);
    expect(result.html).not.toMatch(/evil\.example/i);
    expect(result.html).toContain(EPUB_CSP_CONTENT);
    expect(result.html).toContain("Hello");
    expect(result.sanitizerUsed).toBe("fallback");
  });

  it("handles </script >, nested <scr<script>ipt>, event-handler reassembly, and double-escaped entities", async () => {
    const spacedEnd = sanitizeEpubXhtml(
      "<html><body><script>window.__xss=1</script ><p>Safe</p><SCRIPT\tfoo='1'>bad()</SCRIPT\n></body></html>",
    );
    expect(spacedEnd.html).not.toMatch(/<script\b/i);
    expect(spacedEnd.html).not.toMatch(/window\.__xss/);
    expect(spacedEnd.html).not.toMatch(/bad\(\)/);
    expect(spacedEnd.html).toContain("<p>Safe</p>");

    const nestedScript = sanitizeEpubXhtml(
      "<html><body><scr<script>x</script>ipt>window.__nested=1</script><p>After</p></body></html>",
    );
    expect(nestedScript.html).not.toMatch(/<script\b/i);
    expect(nestedScript.html).not.toMatch(/window\.__nested/);
    expect(nestedScript.html).toContain("<p>After</p>");

    const nestedIframe = sanitizeEpubXhtml(
      "<html><body><ifr<iframe src='a'></iframe>ame src='https://evil.example'>x</iframe><p>Keep</p></body></html>",
    );
    expect(nestedIframe.html).not.toMatch(/<iframe\b/i);
    expect(nestedIframe.html).not.toMatch(/evil\.example/);
    expect(nestedIframe.html).toContain("<p>Keep</p>");

    const eventReassembly = sanitizeEpubXhtml(
      '<html><body><p ononclick="alert(1)" onclick="alert(2)" o onclick="x" nclick="y" onerror=alert(3)>Safe</p><img/onerror="alert(4)" src="cover.png" /><p oonclick="ignored">Attr</p><p on="1"click="alert(5)">Split</p><a href="java\tscript:alert(6)">Link</a></body></html>',
    );
    expect(eventReassembly.html).not.toMatch(/\bon[a-z0-9_-]*\s*=/i);
    expect(eventReassembly.html).not.toMatch(/alert\([12346]\)/);
    expect(eventReassembly.html).toContain('src="cover.png"');
    expect(eventReassembly.html).toContain("Safe");
    expect(eventReassembly.html).toContain('<p oonclick="ignored">Attr</p>');
    expect(eventReassembly.html).toContain('<p click="alert(5)">Split</p>');
    expect(eventReassembly.html).not.toMatch(/href=/i);

    const styleSpacedEnd = sanitizeEpubXhtml(
      "<html><head><style>@import url(https://evil.example/a.css); body { background: url(https://evil.example/b.png); }</style ></head><body><p>Styled</p></body></html>",
    );
    expect(styleSpacedEnd.html).not.toMatch(/@import/i);
    expect(styleSpacedEnd.html).not.toMatch(/evil\.example/i);
    expect(styleSpacedEnd.html).toContain("<p>Styled</p>");

    const { zipSync, strToU8 } = await import("fflate");
    const containerXml =
      '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>';
    const opfXml =
      '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>A &amp;lt;B&amp;gt; &amp;amp; C</dc:title><dc:creator>Jane &amp;lt;Doe&amp;gt;</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="ch1"/></spine></package>';
    const ch1Xml =
      "<html><body><script>alert(1)</script ><scr<script></script>ipt>alert(2)</script><p>Entity &amp;lt;tag&amp;gt; &amp;amp; ok</p></body></html>";
    const epubBytes = zipSync({
      mimetype: [strToU8("application/epub+zip"), { level: 0 }],
      "META-INF/container.xml": strToU8(containerXml),
      "OEBPS/content.opf": strToU8(opfXml),
      "OEBPS/ch1.xhtml": strToU8(ch1Xml),
    });
    const archive = await loadValidatedEpubArchive({
      fileName: "entities-and-tags.epub",
      byteLength: epubBytes.byteLength,
      mimeType: "application/epub+zip",
      async readAll() {
        return epubBytes;
      },
    });
    expect(archive.metadata.title).toBe("A &lt;B&gt; &amp; C");
    expect(archive.metadata.authors).toEqual(["Jane &lt;Doe&gt;"]);
    expect(archive.spine[0]?.plainText).toBe("Entity &lt;tag&gt; &amp; ok");
    expect(archive.spine[0]?.sanitizedHtml).not.toMatch(/<script\b/i);
    expect(archive.spine[0]?.sanitizedHtml).not.toMatch(/alert\(/);
    archive.revokeAll();
  });

  it.each([
    ["adv-drm-encrypted.epub", "DRM_PROTECTED"],
    ["adv-zip-bomb-ratio.epub", "ZIP_BOMB_RATIO"],
    ["adv-xxe-container.epub", "UNSAFE_XML_ENTITY"],
    ["adv-path-traversal.epub", "UNSAFE_ARCHIVE_PATH"],
    ["adv-truncated.epub", "CORRUPT_ARCHIVE"],
  ] as const)("rejects %s before loader with %s", async (fileName, expectedCode) => {
    await expect(loadValidatedEpubArchive(loadFixtureSource(fileName))).rejects.toMatchObject({
      name: ImportValidationError.name,
      code: expectedCode,
    });
  });

  it("tracks and revokes created Blob URLs on revokeAll()", async () => {
    const archive = await loadValidatedEpubArchive(loadFixtureSource("epub2-minimal.epub"));
    const url1 = archive.createBlobUrl("<p>one</p>", "application/xhtml+xml");
    const url2 = archive.createBlobUrl(new Uint8Array([1, 2, 3]), "image/png");
    expect(url1.startsWith("blob:")).toBe(true);
    expect(url2.startsWith("blob:")).toBe(true);
    expect(archive.getActiveBlobCount()).toBe(2);
    expect(archive.getRevokedCount()).toBe(0);

    archive.revokeAll();
    expect(archive.getActiveBlobCount()).toBe(0);
    expect(archive.getRevokedCount()).toBe(2);
  });
});

describe("@lector/reader-epub — FoliateEpubEngine", () => {
  it("exposes expected base capabilities", () => {
    expect(epubCapabilities).toEqual({
      reflowable: true,
      pagination: true,
      fontAdjustment: true,
      themeAdjustment: true,
      textSelection: true,
      zoom: false,
      toc: true,
    });
  });

  it("updates capabilities to reflowable: false for fixed-layout EPUB", async () => {
    const engine = new FoliateEpubEngine();
    const events: ReaderEvent[] = [];
    const unsubscribe = engine.subscribe((e) => events.push(e));

    await engine.open(loadFixtureSource("epub3-fixed-layout.epub"));
    expect(engine.capabilities.reflowable).toBe(false);
    expect(events.some((e) => e.type === "ready")).toBe(true);
    expect(events.some((e) => e.type === "capabilitieschange" && !e.capabilities.reflowable)).toBe(
      true,
    );

    await engine.close();
    unsubscribe();
    expect(engine.capabilities.reflowable).toBe(true);
  });

  it("supports TOC navigation, progress, and TextQuoteAnchor round-trip", async () => {
    const engine = new FoliateEpubEngine();
    await engine.open(loadFixtureSource("epub3-reflow-nested-toc.epub"));

    const toc = await engine.getToc();
    expect(toc.length).toBeGreaterThanOrEqual(1);

    const initialLoc = await engine.getCurrentLocation();
    expect(initialLoc?.format).toBe("epub");
    expect(initialLoc?.engine).toBe("foliate-js");
    expect(initialLoc?.progression).toBe(0);

    // Jump by progression to second chapter
    await engine.goTo({
      format: "epub",
      version: 1,
      payload: { kind: "epub", progression: 0.75 },
    });
    const secondLoc = await engine.getCurrentLocation();
    expect(secondLoc?.progression).toBeCloseTo(0.75, 2);
    expect(await engine.getProgress()).toBeCloseTo(0.75, 2);

    // Jump back using textQuote fallback without href/cfi
    const quote = initialLoc?.quote;
    expect(quote?.exact.length).toBeGreaterThan(0);
    await engine.goTo({
      format: "epub",
      version: 1,
      payload: { kind: "epub", textQuote: quote },
    });
    const restoredLoc = await engine.getCurrentLocation();
    expect(restoredLoc?.native.kind).toBe("epub");
    if (restoredLoc?.native.kind === "epub") {
      expect(restoredLoc.native.href).toBe(
        initialLoc?.native.kind === "epub" ? initialLoc.native.href : undefined,
      );
    }

    await engine.close();
    expect(await engine.getCurrentLocation()).toBeNull();
    expect(await engine.getProgress()).toBeNull();
  });

  it("applies per-book presentation settings and decorations, and revokes blobs on close", async () => {
    const engine = new FoliateEpubEngine();
    await engine.open(loadFixtureSource("epub2-minimal.epub"));

    await engine.applyPresentation({
      layout: "scroll",
      theme: "sepia",
      fontSize: 18,
      lineHeight: 1.6,
      margins: 24,
    });
    expect(engine.getPresentation()).toEqual({
      layout: "scroll",
      columnCount: 2,
      theme: "sepia",
      fontSize: 18,
      lineHeight: 1.6,
      margins: 24,
      measureCh: 70,
    });

    await engine.applyPresentation({ columnCount: 1 });
    expect(engine.getPresentation().columnCount).toBe(1);

    await engine.applyDecorations([
      {
        id: "hl-1",
        kind: "highlight",
        color: "#ffeb3b",
        anchor: { format: "epub", version: 1, payload: { kind: "epub", progression: 0.2 } },
      },
    ]);
    expect(engine.getDecorations()).toHaveLength(1);

    const archive = engine.getArchive();
    expect(archive).not.toBeNull();
    archive?.createBlobUrl("<p>chapter</p>", "application/xhtml+xml");
    expect(archive?.getActiveBlobCount()).toBe(1);

    await engine.close();
    expect(archive?.getActiveBlobCount()).toBe(0);
    expect(archive?.getRevokedCount()).toBe(1);
    expect(engine.getDecorations()).toHaveLength(0);
  });

  it("emits error event and rejects when opening adversarial EPUB", async () => {
    const engine = new FoliateEpubEngine();
    const errors: Error[] = [];
    engine.subscribe((e) => {
      if (e.type === "error") errors.push(e.error);
    });

    await expect(engine.open(loadFixtureSource("adv-drm-encrypted.epub"))).rejects.toThrow();
    expect(errors).toHaveLength(1);
    expect(await engine.getCurrentLocation()).toBeNull();
  });

  it("supports canonical theme + typography settings and validates registerFontFace family", async () => {
    const engine = new FoliateEpubEngine();
    await engine.open(loadFixtureSource("epub2-minimal.epub"));

    await engine.applyPresentation({
      theme: "night-amber",
      fontFamily: "Source Serif 4",
      measureCh: 65,
      letterSpacing: 0.02,
      textAlign: "justify",
    });
    expect(engine.getPresentation()).toMatchObject({
      theme: "night-amber",
      fontFamily: "Source Serif 4",
      measureCh: 65,
      letterSpacing: 0.02,
      textAlign: "justify",
    });

    await expect(
      engine.registerFontFace("Bad; url(https://evil.example)", new ArrayBuffer(0)),
    ).rejects.toThrow(/Invalid font family/);

    // Headless no-op for valid font family without active iframe
    await expect(engine.registerFontFace("Literata", new ArrayBuffer(0))).resolves.toBeUndefined();
    await engine.close();
  });

  it("emits XML-well-formed self-closing CSP meta tag for application/xhtml+xml iframes", () => {
    const result = sanitizeEpubXhtml("<html><head></head><body><p>Hi</p></body></html>");
    expect(result.html).toMatch(
      /<meta\s+http-equiv="Content-Security-Policy"\s+content="[^"]*"\s*\/>/,
    );
    expect(result.html).toContain("font-src data: blob:;");
  });

  it("steps between spine items in headless mode when stepPage(-1 | 1) is called", async () => {
    const engine = new FoliateEpubEngine();
    await engine.open(loadFixtureSource("epub3-reflow-nested-toc.epub"));
    const first = await engine.getCurrentLocation();
    expect(first?.native.kind).toBe("epub");

    await engine.stepPage(1);
    const second = await engine.getCurrentLocation();
    expect(second?.progression).toBeGreaterThan(first?.progression ?? 0);

    await engine.stepPage(-1);
    const back = await engine.getCurrentLocation();
    expect(back?.progression).toBe(first?.progression);
    await engine.close();
  });

  it("maps margins and measure onto paginator attributes differently for 1-column vs 2-column", () => {
    const oneCol = resolvePaginatorLayoutAttrs({
      layout: "paginated",
      columnCount: 1,
      margins: 48,
      fontSize: 20,
      measureCh: 80,
    });
    expect(oneCol).toEqual({
      flow: "paginated",
      maxColumnCount: "1",
      margin: "48px",
      gap: "9%",
      maxInlineSize: "896px",
    });

    const twoCol = resolvePaginatorLayoutAttrs({
      layout: "paginated",
      columnCount: 2,
      margins: 24,
      fontSize: 18,
      measureCh: 56,
    });
    expect(twoCol).toEqual({
      flow: "paginated",
      maxColumnCount: "2",
      margin: "24px",
      gap: "7%",
      maxInlineSize: "564px",
    });

    const twoColZero = resolvePaginatorLayoutAttrs({
      layout: "paginated",
      columnCount: 2,
      margins: 0,
      fontSize: 18,
      measureCh: 56,
    });
    expect(twoColZero).toEqual({
      flow: "paginated",
      maxColumnCount: "2",
      margin: "0px",
      gap: "3%",
      maxInlineSize: "564px",
    });

    const scroll = resolvePaginatorLayoutAttrs({
      layout: "scroll",
      columnCount: 2,
      margins: 0,
      fontSize: 18,
      measureCh: 70,
    });
    expect(scroll).toEqual({
      flow: "scrolled",
      maxColumnCount: "1",
      margin: "0px",
      gap: "0%",
      maxInlineSize: "706px",
    });
  });

  it("re-runs paginator render after setStyles on reflow changes but skips pure theme changes", async () => {
    const engine = new FoliateEpubEngine();
    await engine.open(loadFixtureSource("epub2-minimal.epub"));

    const calls: string[] = [];
    const internal = engine as unknown as {
      foliateView: {
        setStyles: (css: string) => void;
        setAttribute: (name: string, value: string) => void;
        render: () => void;
      } | null;
    };
    internal.foliateView = {
      setStyles: () => {
        calls.push("setStyles");
      },
      setAttribute: (name) => {
        calls.push(`attr:${name}`);
      },
      render: () => {
        calls.push("render");
      },
    };

    // Pure theme change should not trigger a reflow render.
    await engine.applyPresentation({ theme: "matte-charcoal" });
    expect(calls).toEqual([
      "setStyles",
      "attr:flow",
      "attr:max-column-count",
      "attr:margin",
      "attr:gap",
      "attr:max-inline-size",
    ]);

    // Font size change must call setStyles BEFORE render() so progress recalculates with new metrics.
    calls.length = 0;
    await engine.applyPresentation({ fontSize: 24 });
    expect(calls[0]).toBe("setStyles");
    expect(calls[calls.length - 1]).toBe("render");

    await engine.close();
  });

  it("overrides embedded EPUB font-family rules with !important and caches registered fonts", async () => {
    const engine = new FoliateEpubEngine();
    await engine.open(loadFixtureSource("epub2-minimal.epub"));

    let lastCss = "";
    const internal = engine as unknown as {
      foliateView: {
        setStyles: (css: string) => void;
        setAttribute: () => void;
        render: () => void;
        getContents: () => Array<{ doc: { fonts: { add: (f: unknown) => void } } }>;
      } | null;
      registeredFonts: Map<string, { family: string; data: ArrayBuffer }>;
    };
    const addedFaces: unknown[] = [];
    const originalFontFace = (globalThis as { FontFace?: unknown }).FontFace;
    (globalThis as { FontFace?: unknown }).FontFace = class MockFontFace {
      family: string;
      source: ArrayBuffer;
      constructor(family: string, source: ArrayBuffer) {
        this.family = family;
        this.source = source;
      }
      async load() {
        return this;
      }
    };
    try {
      const mockDoc = { fonts: { add: (f: unknown) => addedFaces.push(f) } };
      internal.foliateView = {
        setStyles: (css) => {
          lastCss = css;
        },
        setAttribute: () => {},
        render: () => {},
        getContents: () => [{ doc: mockDoc }],
      };

      await engine.applyPresentation({ fontFamily: "Lora" });
      expect(lastCss).toContain('font-family: "Lora", serif !important;');
      expect(lastCss).toContain("body p");
      expect(lastCss).toContain("body pre, body code, body kbd, body samp");

      await engine.registerFontFace("Lora", new Uint8Array([1, 2, 3]).buffer, { weight: "400" });
      expect(addedFaces).toHaveLength(1);
      expect(internal.registeredFonts.has("Lora|400|normal")).toBe(true);

      // Re-registering the same font into the same doc must not reload it redundantly.
      await engine.registerFontFace("Lora", new Uint8Array([1, 2, 3]).buffer, { weight: "400" });
      expect(addedFaces).toHaveLength(1);
    } finally {
      if (originalFontFace === undefined) {
        delete (globalThis as { FontFace?: unknown }).FontFace;
      } else {
        (globalThis as { FontFace?: unknown }).FontFace = originalFontFace;
      }
      await engine.close();
    }
  });

  it("exposes raw spine byte lengths, Kindle locations, and word-based chapter metrics", async () => {
    const engine = new FoliateEpubEngine();
    await engine.open(loadFixtureSource("epub3-reflow-nested-toc.epub"));
    const archive = engine.getArchive();
    expect(archive).not.toBeNull();
    for (const item of archive?.spine ?? []) {
      expect(item.rawByteLength).toBeGreaterThan(0);
    }

    const index = engine.getMetricsIndex();
    expect(index).not.toBeNull();
    expect(index?.totalBytes).toBeGreaterThan(0);
    expect(index?.totalLocations).toBeGreaterThanOrEqual(1);
    expect(index?.totalWords).toBeGreaterThan(0);
    expect(index?.hasWordCounts).toBe(true);

    const startLoc = await engine.getCurrentLocation();
    expect(startLoc).not.toBeNull();
    const startMetrics = startLoc ? engine.getPositionMetrics(startLoc) : null;
    expect(startMetrics?.location).toBe(1);
    expect(startMetrics?.totalLocations).toBe(index?.totalLocations);
    expect(startMetrics?.bookWordsRemaining).toBe(index?.totalWords);

    await engine.close();
    expect(engine.getMetricsIndex()).toBeNull();
  });

  it("emits theme rules for code/pre, font fallbacks, justify hyphenation, img sizing, and !important typography", async () => {
    const engine = new FoliateEpubEngine();
    await engine.open(loadFixtureSource("epub2-minimal.epub"));

    let lastCss = "";
    const internal = engine as unknown as {
      foliateView: { setStyles: (css: string) => void } | null;
    };
    internal.foliateView = {
      setStyles: (css) => {
        lastCss = css;
      },
    };

    await engine.applyPresentation({
      theme: "matte-charcoal",
      fontFamily: "Inter",
      fontSize: 20,
      lineHeight: 1.7,
      letterSpacing: 0.03,
      textAlign: "justify",
    });

    expect(lastCss).toContain("-webkit-font-smoothing: antialiased;");
    expect(lastCss).toContain('font-family: "Inter", sans-serif !important;');
    expect(lastCss).toContain("font-size: 20px !important;");
    expect(lastCss).toContain("line-height: 1.7 !important;");
    expect(lastCss).toContain("letter-spacing: 0.03em !important;");
    expect(lastCss).toContain("text-align: justify !important;");
    expect(lastCss).toContain("hyphens: auto;");
    expect(lastCss).toContain("overflow-wrap: break-word;");
    expect(lastCss).toContain("img, svg { max-width: 100%; height: auto; }");
    expect(lastCss).toContain("body code, body pre, body kbd, body samp");
    expect(lastCss).toContain("background-color: rgba(255, 255, 255, 0.08) !important;");
    expect(lastCss).toContain("body span:not(pre span):not(code span)");
    expect(lastCss).toContain("ui-monospace");

    await engine.close();
  });

  it("goTo prefers payload.cfi when present and adopts post-jump lastLocation", async () => {
    const engine = new FoliateEpubEngine();
    await engine.open(loadFixtureSource("epub3-reflow-nested-toc.epub"));

    const goToTargets: unknown[] = [];
    const internal = engine as unknown as {
      foliateView: {
        goTo: (target: unknown) => Promise<void>;
        lastLocation?: { index?: number; fraction?: number; size?: number; cfi?: string } | null;
      } | null;
    };
    internal.foliateView = {
      goTo: async (target) => {
        goToTargets.push(target);
      },
      lastLocation: { index: 1, fraction: 0.5, size: 0.25, cfi: "epubcfi(/6/4!/4/2)" },
    };

    await engine.goTo({
      format: "epub",
      version: 1,
      payload: { kind: "epub", cfi: "epubcfi(/6/4!/4/1)", progression: 0.2 },
    });
    expect(goToTargets).toEqual(["epubcfi(/6/4!/4/1)"]);

    const loc = await engine.getCurrentLocation();
    expect(loc?.native.kind).toBe("epub");
    if (loc?.native.kind === "epub") {
      expect(loc.native.cfi).toBe("epubcfi(/6/4!/4/2)");
    }

    await engine.close();
  });

  it("close() survives foliateBook.destroy() throwing and still revokes blobs and clears registeredFonts", async () => {
    const engine = new FoliateEpubEngine();
    await engine.open(loadFixtureSource("epub2-minimal.epub"));
    const archive = engine.getArchive();
    archive?.createBlobUrl("<p>x</p>", "application/xhtml+xml");

    const internal = engine as unknown as {
      foliateBook: { destroy: () => void } | null;
      registeredFonts: Map<string, unknown>;
    };
    internal.registeredFonts.set("Lora|400|normal", { family: "Lora", data: new ArrayBuffer(0) });
    internal.foliateBook = {
      destroy: () => {
        throw new Error("destroy boom");
      },
    };

    await expect(engine.close()).resolves.toBeUndefined();
    expect(archive?.getActiveBlobCount()).toBe(0);
    expect(archive?.getRevokedCount()).toBe(1);
    expect(internal.registeredFonts.size).toBe(0);
    expect(await engine.getCurrentLocation()).toBeNull();
  });

  it("registerFontFace isolates per-iframe load failures without rejecting", async () => {
    const engine = new FoliateEpubEngine();
    await engine.open(loadFixtureSource("epub2-minimal.epub"));

    const originalFontFace = (globalThis as { FontFace?: unknown }).FontFace;
    let calls = 0;
    const addedFaces: unknown[] = [];
    (globalThis as { FontFace?: unknown }).FontFace = class FlakyFontFace {
      async load() {
        calls += 1;
        if (calls === 1) throw new Error("restricted iframe");
        return this;
      }
    };
    try {
      const internal = engine as unknown as {
        foliateView: {
          getContents: () => Array<{ doc: { fonts: { add: (f: unknown) => void } } }>;
        } | null;
      };
      internal.foliateView = {
        getContents: () => [
          { doc: { fonts: { add: (f) => addedFaces.push(f) } } },
          { doc: { fonts: { add: (f) => addedFaces.push(f) } } },
        ],
      };

      await expect(
        engine.registerFontFace("Lora", new Uint8Array([1, 2]).buffer),
      ).resolves.toBeUndefined();
      expect(calls).toBe(2);
      expect(addedFaces).toHaveLength(1);
    } finally {
      if (originalFontFace === undefined) {
        delete (globalThis as { FontFace?: unknown }).FontFace;
      } else {
        (globalThis as { FontFace?: unknown }).FontFace = originalFontFace;
      }
      await engine.close();
    }
  });

  it("zip-loader enforces entry-count and uncompressed-size caps and caches sanitized non-spine assets", async () => {
    await expect(
      loadValidatedEpubArchive(loadFixtureSource("epub3-reflow-nested-toc.epub"), {
        maxEntries: 1,
      }),
    ).rejects.toThrow(/maximum entry count/);

    await expect(
      loadValidatedEpubArchive(loadFixtureSource("epub3-reflow-nested-toc.epub"), {
        maxTotalUncompressedBytes: 16,
      }),
    ).rejects.toThrow(/maximum uncompressed size/);

    const archive = await loadValidatedEpubArchive(
      loadFixtureSource("epub3-reflow-nested-toc.epub"),
    );
    const nonSpineHtml = archive.entries.find(
      (entry) =>
        /\.(xhtml|html|htm|svg)$/i.test(entry.filename) &&
        !archive.spine.some((s) => s.href.toLowerCase() === entry.filename.toLowerCase()),
    );
    expect(nonSpineHtml).toBeDefined();
    if (nonSpineHtml) {
      const first = await archive.loadText(nonSpineHtml.filename);
      const second = await archive.loadText(nonSpineHtml.filename);
      const blob = await archive.loadBlob(nonSpineHtml.filename);
      expect(first).not.toBeNull();
      expect(second).toBe(first);
      expect(await blob?.text()).toBe(first);
    }
    archive.revokeAll();
  });

  it("expandXmlSelfClosingTags expands non-void XHTML self-closing tags without corrupting void, quoted, or SVG/MathML markup", () => {
    const input = [
      '<?xml version="1.0" encoding="utf-8"?>',
      "<!DOCTYPE html>",
      '<!-- <a id="in-comment"/> -->',
      '<![CDATA[<a id="in-cdata"/>]]>',
      '<p><a id="page_14"/>First paragraph text.</p>',
      '<p><a id="page_15" />Second paragraph text.</p>',
      '<p><A ID="page_16"/>Uppercase anchor.</p>',
      '<p><span id="s1" /><em/>Normal text<br/><hr/><img src="cover.jpg"/></p>',
      '<p><a title="a/>b" href="chap2.xhtml">Link</a></p>',
      '<svg xmlns="http://www.w3.org/2000/svg"><a xlink:href="x"/><path d="M0 0"/></svg>',
      "<math><mi/><mo>+</mo></math>",
      '<p><a id="after-svg"/>After SVG.</p>',
    ].join("\n");

    const out = expandXmlSelfClosingTags(input);

    // Non-void HTML self-closing tags are expanded into explicit pairs
    expect(out).toContain('<p><a id="page_14"></a>First paragraph text.</p>');
    expect(out).toContain('<p><a id="page_15"></a>Second paragraph text.</p>');
    expect(out).toContain('<p><A ID="page_16"></A>Uppercase anchor.</p>');
    expect(out).toContain(
      '<p><span id="s1"></span><em></em>Normal text<br/><hr/><img src="cover.jpg"/></p>',
    );
    expect(out).toContain('<p><a id="after-svg"></a>After SVG.</p>');

    // Preserved untouched
    expect(out).toContain('<?xml version="1.0" encoding="utf-8"?>');
    expect(out).toContain('<!-- <a id="in-comment"/> -->');
    expect(out).toContain('<![CDATA[<a id="in-cdata"/>]]>');
    expect(out).toContain('<p><a title="a/>b" href="chap2.xhtml">Link</a></p>');
    expect(out).toContain(
      '<svg xmlns="http://www.w3.org/2000/svg"><a xlink:href="x"/><path d="M0 0"/></svg>',
    );
    expect(out).toContain("<math><mi/><mo>+</mo></math>");
  });

  it("sanitizeEpubXhtml expands self-closing anchor tags before sanitization", () => {
    const raw =
      '<html><body><p><a id="page_42"/>Layla\'s place is a one-story house.</p></body></html>';
    const result = sanitizeEpubXhtml(raw);
    expect(result.html).toContain(
      '<p><a id="page_42"></a>Layla\'s place is a one-story house.</p>',
    );
  });

  it("presentation CSS applies accent color only to links with href, not bare anchor targets", async () => {
    const engine = new FoliateEpubEngine();
    await engine.open(loadFixtureSource("epub2-minimal.epub"));

    let lastCss = "";
    const internal = engine as unknown as {
      foliateView: { setStyles: (css: string) => void } | null;
    };
    internal.foliateView = {
      setStyles: (css) => {
        lastCss = css;
      },
    };

    await engine.applyPresentation({ theme: "warm-paper" });
    expect(lastCss).toContain(
      "body a[href], body a:link, body a:visited { color: #2E5E73 !important; }",
    );
    expect(lastCss).not.toContain("body a, body a:link");

    await engine.close();
  });

  it("getReadableContent reads chapter doc via foliateView.getContents() even when shadowRoot is closed (null)", async () => {
    const engine = new FoliateEpubEngine();
    await engine.open(loadFixtureSource("epub2-minimal.epub"));

    const chapterBody = { textContent: "Chapter one prose begins here." };
    const chapterDoc = { body: chapterBody };
    const internal = engine as unknown as {
      foliateView: {
        shadowRoot?: null;
        getContents: () => Array<{ doc: typeof chapterDoc; index: number }>;
      } | null;
    };
    internal.foliateView = {
      shadowRoot: null,
      getContents: () => [{ doc: chapterDoc, index: 0 }],
    };

    const content = await (
      engine as unknown as {
        getReadableContent(): Promise<{ kind: string; doc?: unknown; root?: unknown } | null>;
      }
    ).getReadableContent();
    expect(content).toEqual({
      kind: "dom",
      doc: chapterDoc,
      root: chapterBody,
      isPaginated: true,
    });

    await engine.close();
    const afterClose = await (
      engine as unknown as { getReadableContent(): Promise<unknown> }
    ).getReadableContent();
    expect(afterClose).toBeNull();
  });

  it("detects EPUB footnote, endnote, citation, backlink, and superscript reference links", () => {
    expect(detectEpubReferenceLink({ href: "#fn1", epubType: "noteref", text: "1" })).toEqual({
      isReference: true,
      kind: "footnote",
    });
    expect(detectEpubReferenceLink({ href: "notes.xhtml#n2", role: "doc-noteref" })).toEqual({
      isReference: true,
      kind: "footnote",
    });
    expect(detectEpubReferenceLink({ href: "#endnote-3", className: "endnote-ref" })).toEqual({
      isReference: true,
      kind: "endnote",
    });
    expect(detectEpubReferenceLink({ href: "#bib12", className: "cite" })).toEqual({
      isReference: true,
      kind: "citation",
    });
    expect(detectEpubReferenceLink({ href: "#ref1", role: "doc-backlink" })).toEqual({
      isReference: true,
      kind: "backlink",
    });
    expect(detectEpubReferenceLink({ href: "#x", isSuperscript: true, text: "[4]" })).toEqual({
      isReference: true,
      kind: "footnote",
    });
    expect(detectEpubReferenceLink({ href: "chapter2.xhtml", text: "Next chapter" })).toEqual({
      isReference: false,
      kind: "reference",
    });
    expect(
      detectEpubReferenceLink({ href: "https://example.com#fn1", epubType: "noteref" }),
    ).toEqual({
      isReference: false,
      kind: "reference",
    });
  });

  it("matches EPUB fragment references in linear time without ReDoS backtracking", () => {
    const validRefs = [
      ["#fn1", "footnote"],
      ["#fn-12", "footnote"],
      ["#fn_12a", "footnote"],
      ["#fn.3-b_4", "footnote"],
      ["#fn:99xyz", "footnote"],
      ["#footnote1", "footnote"],
      ["#endnote-12a", "endnote"],
      ["#en0", "endnote"],
      ["#en0a9", "endnote"],
      ["#note42", "footnote"],
      ["#ref-7", "footnote"],
      ["#bib12", "citation"],
      ["#cite3a", "citation"],
      ["#ftn1", "footnote"],
      ["#edn2", "endnote"],
      ["#nt5_1", "footnote"],
    ] as const;
    for (const [href, kind] of validRefs) {
      expect(detectEpubReferenceLink({ href })).toEqual({ isReference: true, kind });
    }

    const invalidRefs = ["#fn", "#fn-abc", "#section-1", "#note1!", "#fn0a!", "#chapter1"] as const;
    for (const href of invalidRefs) {
      expect(detectEpubReferenceLink({ href })).toEqual({
        isReference: false,
        kind: "reference",
      });
    }

    const longEnDigits = `en0${"0".repeat(50_000)}`;
    const startValid = performance.now();
    expect(detectEpubReferenceLink({ href: `#${longEnDigits}` })).toEqual({
      isReference: true,
      kind: "endnote",
    });
    expect(performance.now() - startValid).toBeLessThan(200);

    // Note: `#en0...!` matches the unanchored endnote prefix check (`en[-_.]?\d`),
    // while `#note0...!` and `#fn0...!` exercise the failing path of EPUB_FRAG_REF_RE.
    const startEnBang = performance.now();
    expect(detectEpubReferenceLink({ href: `#${longEnDigits}!` })).toEqual({
      isReference: true,
      kind: "endnote",
    });
    expect(performance.now() - startEnBang).toBeLessThan(200);

    const startNoteInvalid = performance.now();
    expect(detectEpubReferenceLink({ href: `#note${"0".repeat(50_000)}!` })).toEqual({
      isReference: false,
      kind: "reference",
    });
    expect(performance.now() - startNoteInvalid).toBeLessThan(200);

    const startFnInvalid = performance.now();
    expect(detectEpubReferenceLink({ href: `#fn${"0".repeat(50_000)}!` })).toEqual({
      isReference: false,
      kind: "reference",
    });
    expect(performance.now() - startFnInvalid).toBeLessThan(200);
  });

  it("extracts normalized plain-text footnote snippets from sanitized EPUB HTML", () => {
    const html = `<section><aside id="fn1"><p>See <em>Smith &amp; Jones</em> (2024), pp. 12&ndash;18.</p></aside></section>`;
    const snippet = extractFootnoteSnippetFromHtml(html, "fn1");
    expect(snippet).toBe("See Smith & Jones (2024), pp. 12&ndash;18.");
    const longHtml = `<aside id="fn2">${"word ".repeat(150)}</aside>`;
    const truncated = extractFootnoteSnippetFromHtml(longHtml, "fn2", 60);
    expect(truncated.length).toBeLessThanOrEqual(60);
    expect(truncated.endsWith("…")).toBe(true);
  });

  it("decodes EPUB snippet entities in a single pass without double-unescaping (CS#24)", () => {
    const doubleEscapedHtml = `<aside id="fn-dbl"><p>&amp;lt; &amp;gt; &amp;quot; &amp;#39; &amp;apos; &amp;amp; &amp;nbsp;</p></aside>`;
    expect(extractFootnoteSnippetFromHtml(doubleEscapedHtml, "fn-dbl")).toBe(
      "&lt; &gt; &quot; &#39; &apos; &amp; &nbsp;",
    );

    const upperDoubleEscaped = `<aside id="fn-up"><p>&AMP;lt;script&AMP;gt;</p></aside>`;
    expect(extractFootnoteSnippetFromHtml(upperDoubleEscaped, "fn-up")).toBe("&lt;script&gt;");

    const normalHtml = `<aside id="fn-norm"><p>Tom&nbsp;&amp;&nbsp;Jerry &lt;1&gt; &quot;hi&quot; &#39;a&#39; &apos;b&apos; &NBSP; end</p></aside>`;
    expect(extractFootnoteSnippetFromHtml(normalHtml, "fn-norm")).toBe(
      `Tom & Jerry <1> "hi" 'a' 'b' end`,
    );

    const mixedHtml = `<aside id="fn-mix"><p>Compare <code>&amp;lt;em&amp;gt;</code> with &lt;em&gt; &amp; &quot;notes&quot;.</p></aside>`;
    expect(extractFootnoteSnippetFromHtml(mixedHtml, "fn-mix")).toBe(
      `Compare &lt;em&gt; with <em> & "notes".`,
    );
  });

  it("preserves #fragment when navigating live foliateView via goTo", async () => {
    const engine = new FoliateEpubEngine();
    await engine.open(loadFixtureSource("epub3-reflow-nested-toc.epub"));
    const spineHref = engine.getArchive()?.spine[0]?.href;
    expect(spineHref).toBeTruthy();

    const goToMock = vi.fn(async () => {});
    (engine as unknown as { foliateView: { goTo: typeof goToMock } }).foliateView = {
      goTo: goToMock,
    };

    await engine.goTo({
      format: "epub",
      version: 1,
      payload: { kind: "epub", href: `${spineHref}#fn-1` },
    });

    expect(goToMock).toHaveBeenCalledWith(`${spineHref}#fn-1`);
    await engine.close();
  });

  it("enforces line-height on common text containers in applyPresentation CSS", async () => {
    const engine = new FoliateEpubEngine();
    await engine.open(loadFixtureSource("epub3-reflow-nested-toc.epub"));
    const setStylesMock = vi.fn();
    (engine as unknown as { foliateView: { setStyles: typeof setStylesMock } }).foliateView = {
      setStyles: setStylesMock,
    };

    await engine.applyPresentation({ lineHeight: 1.85 });

    expect(setStylesMock).toHaveBeenCalledTimes(1);
    const css = setStylesMock.mock.calls[0]?.[0] as string;
    expect(css).toMatch(/body p[^{]*\{[^}]*line-height:\s*1\.85\s*!important/);
    await engine.close();
  });

  it("cancels and suppresses foliate-js setStyles rAF callbacks after close() to prevent docBackground crash", async () => {
    const rafCallbacks = new Map<number, (time: number) => void>();
    let nextId = 1;
    const g = globalThis as {
      requestAnimationFrame?: ((cb: (time: number) => void) => number) | undefined;
      cancelAnimationFrame?: ((id: number) => void) | undefined;
    };
    const prevRaf = g.requestAnimationFrame;
    const prevCancel = g.cancelAnimationFrame;
    g.requestAnimationFrame = (cb) => {
      const id = nextId++;
      rafCallbacks.set(id, cb);
      return id;
    };
    g.cancelAnimationFrame = (id) => {
      rafCallbacks.delete(id);
    };

    try {
      const engine = new FoliateEpubEngine();
      await engine.open(loadFixtureSource("epub3-reflow-nested-toc.epub"));
      let view: { docBackground: string } | null = { docBackground: "#fff" };
      const paginator = {
        setStyles: () => {
          g.requestAnimationFrame?.(() => {
            if (!view) {
              throw new TypeError("Cannot read properties of null (reading 'docBackground')");
            }
            void view.docBackground;
          });
        },
        destroy: () => {
          view = null;
        },
      };
      (engine as unknown as { foliateView: typeof paginator }).foliateView = paginator;

      await engine.applyPresentation({ theme: "matte-charcoal" });
      await engine.close();

      // Even if a frame callback had already been dequeued by the browser, it must not throw.
      expect(rafCallbacks.size).toBe(0);
      for (const cb of rafCallbacks.values()) {
        expect(() => cb(16)).not.toThrow();
      }
    } finally {
      g.requestAnimationFrame = prevRaf;
      g.cancelAnimationFrame = prevCancel;
    }
  });
});
