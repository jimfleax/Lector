import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  detectValidatedImageMimeType,
  extractEmbeddedCover,
  extractEpubCover,
  extractHtmlCover,
} from "./cover-extractor.js";

// Minimal valid 1x1 PNG bytes
const SAMPLE_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

// Minimal JPEG magic bytes (padded to >=12 bytes)
const SAMPLE_JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0xff, 0xd9,
]);

// Minimal WebP magic bytes
const SAMPLE_WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);

function makeContainerXml(opfPath = "OEBPS/content.opf"): Uint8Array {
  return strToU8(
    `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="${opfPath}" media-type="application/oebps-package+xml"/></rootfiles></container>`,
  );
}

function makeEpub(files: Record<string, Uint8Array>): Uint8Array {
  return zipSync({
    mimetype: strToU8("application/epub+zip"),
    ...files,
  });
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

describe("detectValidatedImageMimeType", () => {
  it("detects JPEG, PNG, WebP, GIF, and safe SVG", () => {
    expect(detectValidatedImageMimeType(SAMPLE_JPEG)).toBe("image/jpeg");
    expect(detectValidatedImageMimeType(SAMPLE_PNG)).toBe("image/png");
    expect(detectValidatedImageMimeType(SAMPLE_WEBP)).toBe("image/webp");
    expect(detectValidatedImageMimeType(strToU8("GIF89a\x01\x00\x01\x00\x00\x00\x00;"))).toBe(
      "image/gif",
    );
    expect(
      detectValidatedImageMimeType(
        strToU8('<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>'),
      ),
    ).toBe("image/svg+xml");
  });

  it("rejects executable bytes and unsafe SVG scripts/external links", () => {
    expect(detectValidatedImageMimeType(strToU8("MZnotanimage123456"))).toBeNull();
    expect(
      detectValidatedImageMimeType(
        strToU8('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      ),
    ).toBeNull();
    expect(
      detectValidatedImageMimeType(
        strToU8(
          '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/x.png"/></svg>',
        ),
      ),
    ).toBeNull();
  });

  it("accepts valid SVG with XML declaration and multiple comments, rejects malformed prologs", () => {
    expect(
      detectValidatedImageMimeType(
        strToU8(
          '<?xml version="1.0" encoding="utf-8"?><!-- c1 --><!-- c2 --><svg xmlns="http://www.w3.org/2000/svg"></svg>',
        ),
      ),
    ).toBe("image/svg+xml");
    expect(detectValidatedImageMimeType(strToU8("<!-- unclosed comment <svg></svg>"))).toBeNull();
    expect(detectValidatedImageMimeType(strToU8('<?xml version="1.0" <svg></svg>'))).toBeNull();
    expect(detectValidatedImageMimeType(strToU8("<svgfoo></svgfoo>"))).toBeNull();
    expect(
      detectValidatedImageMimeType(
        strToU8("<!----><SVG xmlns='http://www.w3.org/2000/svg'></SVG>"),
      ),
    ).toBe("image/svg+xml");
  });

  it("handles repeated XML comment payloads in linear time (CS#5, CS#8)", () => {
    const start1 = performance.now();
    expect(detectValidatedImageMimeType(strToU8(`<!--${"--><!--".repeat(500)}x`))).toBeNull();
    expect(performance.now() - start1).toBeLessThan(500);

    const start2 = performance.now();
    expect(detectValidatedImageMimeType(strToU8(`<!--${"?><!--".repeat(1000)}x`))).toBeNull();
    expect(performance.now() - start2).toBeLessThan(500);

    const start3 = performance.now();
    expect(
      detectValidatedImageMimeType(strToU8(`<?xml version="1.0"?><!--${"?><!--".repeat(1000)}x`)),
    ).toBeNull();
    expect(performance.now() - start3).toBeLessThan(500);
  });
});

describe("extractEpubCover", () => {
  it("extracts EPUB 3 cover-image manifest item", () => {
    const epub = makeEpub({
      "META-INF/container.xml": makeContainerXml(),
      "OEBPS/content.opf": strToU8(`
        <package version="3.0" xmlns="http://www.idpf.org/2007/opf">
          <metadata><dc:title>Book</dc:title></metadata>
          <manifest>
            <item id="ci" href="images/cover.jpg" media-type="image/jpeg" properties="cover-image"/>
            <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
          </manifest>
        </package>
      `),
      "OEBPS/images/cover.jpg": SAMPLE_JPEG,
    });

    const cover = extractEpubCover(epub);
    expect(cover).not.toBeNull();
    expect(cover?.source).toBe("epub3-manifest");
    expect(cover?.mimeType).toBe("image/jpeg");
    expect(cover?.entryPath).toBe("OEBPS/images/cover.jpg");
    expect(cover?.bytes).toEqual(SAMPLE_JPEG);
  });

  it("extracts EPUB 2 <meta name='cover' content='...'> in reversed attribute order", () => {
    const epub = makeEpub({
      "META-INF/container.xml": makeContainerXml(),
      "OEBPS/content.opf": strToU8(`
        <package version="2.0" xmlns="http://www.idpf.org/2007/opf">
          <metadata>
            <meta content="my-cover-id" name="cover"/>
          </metadata>
          <manifest>
            <item href="img/front%20cover.png" id="my-cover-id" media-type="image/png"/>
          </manifest>
        </package>
      `),
      "OEBPS/img/front cover.png": SAMPLE_PNG,
    });

    const cover = extractEpubCover(epub);
    expect(cover?.source).toBe("epub2-meta");
    expect(cover?.mimeType).toBe("image/png");
    expect(cover?.entryPath).toBe("OEBPS/img/front cover.png");
    expect(cover?.bytes).toEqual(SAMPLE_PNG);
  });

  it("resolves EPUB 2 guide cover XHTML wrapper to embedded SVG/img image", () => {
    const epub = makeEpub({
      "META-INF/container.xml": makeContainerXml(),
      "OEBPS/content.opf": strToU8(`
        <package version="2.0">
          <metadata/>
          <manifest>
            <item id="cov" href="text/cover.xhtml" media-type="application/xhtml+xml"/>
            <item id="art" href="images/art.webp" media-type="image/webp"/>
          </manifest>
          <guide>
            <reference type="cover" href="text/cover.xhtml"/>
          </guide>
        </package>
      `),
      "OEBPS/text/cover.xhtml": strToU8(
        `<html><body><svg><image xlink:href="../images/art.webp"/></svg></body></html>`,
      ),
      "OEBPS/images/art.webp": SAMPLE_WEBP,
    });

    const cover = extractEpubCover(epub);
    expect(cover?.source).toBe("epub2-guide");
    expect(cover?.mimeType).toBe("image/webp");
    expect(cover?.entryPath).toBe("OEBPS/images/art.webp");
  });

  it("falls back to heuristic manifest cover image and ignores thumbnails/fake bytes", () => {
    const epub = makeEpub({
      "META-INF/container.xml": makeContainerXml(),
      "OEBPS/content.opf": strToU8(`
        <package version="3.0">
          <metadata/>
          <manifest>
            <item id="thumb" href="images/cover-thumb.png" media-type="image/png"/>
            <item id="front" href="images/cover.jpg" media-type="image/jpeg"/>
          </manifest>
        </package>
      `),
      "OEBPS/images/cover-thumb.png": SAMPLE_PNG,
      "OEBPS/images/cover.jpg": SAMPLE_JPEG,
    });

    const cover = extractEpubCover(epub);
    expect(cover?.source).toBe("epub-heuristic");
    expect(cover?.entryPath).toBe("OEBPS/images/cover.jpg");
  });

  it("falls back to first spine item XHTML wrapper image", () => {
    const epub = makeEpub({
      "META-INF/container.xml": makeContainerXml(),
      "OEBPS/content.opf": strToU8(`
        <package version="3.0">
          <metadata/>
          <manifest>
            <item id="titlepage" href="title.xhtml" media-type="application/xhtml+xml"/>
            <item id="img1" href="assets/plate1.png" media-type="image/png"/>
          </manifest>
          <spine>
            <itemref idref="titlepage"/>
          </spine>
        </package>
      `),
      "OEBPS/title.xhtml": strToU8(
        `<html><body><img src="assets/plate1.png" alt="Frontispiece"/></body></html>`,
      ),
      "OEBPS/assets/plate1.png": SAMPLE_PNG,
    });

    const cover = extractEpubCover(epub);
    expect(cover?.source).toBe("epub-spine-wrapper");
    expect(cover?.mimeType).toBe("image/png");
    expect(cover?.entryPath).toBe("OEBPS/assets/plate1.png");
  });

  it("rejects path traversal and unsafe XML entities in EPUB", () => {
    const epubTraversal = makeEpub({
      "META-INF/container.xml": makeContainerXml(),
      "OEBPS/content.opf": strToU8(`
        <package version="3.0">
          <manifest>
            <item id="ci" href="../../etc/passwd" media-type="image/jpeg" properties="cover-image"/>
          </manifest>
        </package>
      `),
    });
    expect(extractEpubCover(epubTraversal)).toBeNull();

    const epubXxe = makeEpub({
      "META-INF/container.xml": makeContainerXml(),
      "OEBPS/content.opf": strToU8(`
        <!DOCTYPE package [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
        <package version="3.0"><manifest/></package>
      `),
    });
    expect(extractEpubCover(epubXxe)).toBeNull();
  });

  it("decodes XML entities in a single pass without double-unescaping (CS#13)", () => {
    // Double-escaped entity must decode once to literal "cov&lt;", matching exact id "cov&lt;"
    // rather than unescaping to "cov<".
    const epubDoubleEscaped = makeEpub({
      "META-INF/container.xml": makeContainerXml(),
      "OEBPS/content.opf": strToU8(`
        <package version="2.0" xmlns="http://www.idpf.org/2007/opf">
          <metadata>
            <meta name="cover" content="cov&amp;lt;"/>
          </metadata>
          <manifest>
            <item id="cov&amp;lt;" href="images/single.png" media-type="image/png"/>
          </manifest>
        </package>
      `),
      "OEBPS/images/single.png": SAMPLE_PNG,
    });
    expect(extractEpubCover(epubDoubleEscaped)?.source).toBe("epub2-meta");

    // A manifest item whose decoded id is "cov<" must NOT match content="cov&amp;lt;".
    const epubMismatch = makeEpub({
      "META-INF/container.xml": makeContainerXml(),
      "OEBPS/content.opf": strToU8(`
        <package version="2.0" xmlns="http://www.idpf.org/2007/opf">
          <metadata>
            <meta name="cover" content="cov&amp;lt;"/>
          </metadata>
          <manifest>
            <item id="cov&lt;" href="images/other.png" media-type="image/png"/>
          </manifest>
        </package>
      `),
      "OEBPS/images/other.png": SAMPLE_PNG,
    });
    expect(extractEpubCover(epubMismatch)).toBeNull();

    // Numeric decimal and hex entity references must also not double-unescape.
    const epubNumericDouble = makeEpub({
      "META-INF/container.xml": makeContainerXml(),
      "OEBPS/content.opf": strToU8(`
        <package version="2.0" xmlns="http://www.idpf.org/2007/opf">
          <metadata>
            <meta name="cover" content="id&amp;#60;&amp;#x3c;"/>
          </metadata>
          <manifest>
            <item id="id&lt;&lt;" href="images/wrong.png" media-type="image/png"/>
          </manifest>
        </package>
      `),
      "OEBPS/images/wrong.png": SAMPLE_PNG,
    });
    expect(extractEpubCover(epubNumericDouble)).toBeNull();
  });

  it("returns null for txt/pdf in extractEmbeddedCover", () => {
    expect(extractEmbeddedCover("txt", strToU8("hello"))).toBeNull();
    expect(extractEmbeddedCover("pdf", strToU8("%PDF-1.4"))).toBeNull();
  });
});

describe("extractHtmlCover", () => {
  it("extracts inline og:image base64 data URI and rejects external URLs", () => {
    const dataUri = `data:image/png;base64,${toBase64(SAMPLE_PNG)}`;
    const htmlWithMeta = strToU8(
      `<!doctype html><html><head><meta content="${dataUri}" property="og:image"/></head><body></body></html>`,
    );
    const metaCover = extractHtmlCover(htmlWithMeta);
    expect(metaCover?.source).toBe("html-meta");
    expect(metaCover?.mimeType).toBe("image/png");
    expect(metaCover?.bytes).toEqual(SAMPLE_PNG);

    const htmlExternal = strToU8(
      `<!doctype html><html><head><meta property="og:image" content="https://example.com/cover.jpg"/></head><body></body></html>`,
    );
    expect(extractHtmlCover(htmlExternal)).toBeNull();
  });

  it("skips tiny tracking pixels and extracts first real inline <img>", () => {
    const tiny = `data:image/png;base64,${toBase64(SAMPLE_PNG)}`;
    const real = `data:image/jpeg;base64,${toBase64(SAMPLE_JPEG)}`;
    const html = strToU8(
      `<!doctype html><html><body><img width="1" height="1" src="${tiny}"/><img src="${real}" alt="Cover"/></body></html>`,
    );
    const cover = extractHtmlCover(html);
    expect(cover?.source).toBe("html-img");
    expect(cover?.mimeType).toBe("image/jpeg");
    expect(cover?.bytes).toEqual(SAMPLE_JPEG);
  });

  it("handles pathological repeated colons and unclosed quotes in linear time (CS#3, CS#4)", () => {
    const colons = ":".repeat(50_000);
    const unclosed = 'a="'.repeat(10_000);
    const html = strToU8(
      `<!doctype html><html><head><meta ${colons} property="og:image"/><meta ${unclosed}></head><body><img ${colons}></body></html>`,
    );
    const start = performance.now();
    expect(extractHtmlCover(html)).toBeNull();
    expect(performance.now() - start).toBeLessThan(500);
  });

  it("parses valid HTML cover attributes with colons and single/double quotes", () => {
    const dataUri = `data:image/png;base64,${toBase64(SAMPLE_PNG)}`;
    // Unclosed double quote skips past the dangling quote so later single-quoted attrs still parse.
    const htmlUnclosedDouble = strToU8(
      `<!doctype html><html><head><meta data-unclosed="x property='og:image' content='${dataUri}'/></head><body></body></html>`,
    );
    expect(extractHtmlCover(htmlUnclosedDouble)?.source).toBe("html-meta");

    // Quoted value containing the opposite quote parses intact.
    const htmlClosedAcrossSingle = strToU8(
      `<!doctype html><html><head><meta data-note="x'y" property="og:image" content="${dataUri}"/></head><body></body></html>`,
    );
    expect(extractHtmlCover(htmlClosedAcrossSingle)?.mimeType).toBe("image/png");

    const validSingleQuoted = strToU8(
      `<!doctype html><html><head><meta name='twitter:image' content='${dataUri}'/></head><body></body></html>`,
    );
    const cover = extractHtmlCover(validSingleQuoted);
    expect(cover?.source).toBe("html-meta");
    expect(cover?.mimeType).toBe("image/png");
  });
});
