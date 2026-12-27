import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

const CORPUS_DIR = dirname(fileURLToPath(import.meta.url));

/** Fixed DOS timestamp (2026-01-01 00:00:00) for deterministic ZIP output. */
const DOS_TIME = 0x0000;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

/** Standard CRC32 lookup table (IEEE 802.3). */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/** @param {Buffer} buf */
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Deterministic minimal ZIP builder using only Node built-in zlib.
 * @param {Array<{ name: string; data: Buffer | string; store?: boolean }>} entries
 * @returns {Buffer}
 */
function buildZip(entries) {
  /** @type {Buffer[]} */
  const localParts = [];
  /** @type {Buffer[]} */
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, "utf8");
    const crc = crc32(raw);
    const useStore = entry.store === true;
    const compressed = useStore ? raw : deflateRawSync(raw, { level: 9 });
    const method = useStore ? 0 : 8;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(DOS_TIME, 10);
    localHeader.writeUInt16LE(DOS_DATE, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(DOS_TIME, 12);
    centralHeader.writeUInt16LE(DOS_DATE, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

/**
 * Deterministic minimal PDF builder with valid xref table.
 * @param {Array<string | Buffer>} objects 1-indexed object bodies
 * @returns {Buffer}
 */
function buildPdf(objects) {
  const parts = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  let offset = parts[0].length;
  /** @type {number[]} */
  const offsets = [0];

  for (let i = 0; i < objects.length; i++) {
    offsets.push(offset);
    const body = Buffer.isBuffer(objects[i]) ? objects[i] : Buffer.from(objects[i], "latin1");
    const header = Buffer.from(`${i + 1} 0 obj\n`, "latin1");
    const footer = Buffer.from("\nendobj\n", "latin1");
    parts.push(header, body, footer);
    offset += header.length + body.length + footer.length;
  }

  const xrefStart = offset;
  const xrefLines = ["xref", `0 ${objects.length + 1}`, "0000000000 65535 f "];
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n `);
  }
  const trailer = `${xrefLines.join("\n")}\ntrailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  parts.push(Buffer.from(trailer, "latin1"));
  return Buffer.concat(parts);
}

/** 1x1 white PNG (67 bytes, CC0 synthetic). */
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const CONTAINER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
`;

const EPUB3_OPF = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:lector:corpus:epub3-reflow</dc:identifier>
    <dc:title>Synthetic EPUB3 Reflow</dc:title>
    <dc:creator>Lector Test Suite</dc:creator>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="chapter2.xhtml" media-type="application/xhtml+xml"/>
    <item id="img1" href="pixel.png" media-type="image/png"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>
`;

const EPUB3_NAV = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en">
  <head><title>Contents</title></head>
  <body>
    <nav epub:type="toc" id="toc">
      <h1>Contents</h1>
      <ol>
        <li>
          <a href="chapter1.xhtml">Chapter One</a>
          <ol>
            <li><a href="chapter1.xhtml#sec1-1">Section 1.1</a></li>
          </ol>
        </li>
        <li><a href="chapter2.xhtml">Chapter Two</a></li>
      </ol>
    </nav>
  </body>
</html>
`;

const EPUB3_CH1 = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
  <head><title>Chapter One</title></head>
  <body>
    <h1>Chapter One</h1>
    <p>Synthetic EPUB3 reflowable content for reader engine validation.</p>
    <section id="sec1-1">
      <h2>Section 1.1</h2>
      <p>Nested navigation target with an inline image.</p>
      <p><img src="pixel.png" alt="Synthetic 1x1 pixel"/></p>
    </section>
  </body>
</html>
`;

const EPUB3_CH2 = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
  <head><title>Chapter Two</title></head>
  <body>
    <h1>Chapter Two</h1>
    <p>Second spine item verifying pagination and progress round-trip.</p>
  </body>
</html>
`;

const EPUB2_OPF = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:lector:corpus:epub2-minimal</dc:identifier>
    <dc:title>Synthetic EPUB2 Minimal</dc:title>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="ch1"/>
  </spine>
</package>
`;

const EPUB2_NCX = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="urn:lector:corpus:epub2-minimal"/>
  </head>
  <docTitle><text>Synthetic EPUB2 Minimal</text></docTitle>
  <navMap>
    <navPoint id="np1" playOrder="1">
      <navLabel><text>Chapter One</text></navLabel>
      <content src="chapter1.xhtml"/>
    </navPoint>
  </navMap>
</ncx>
`;

const EPUB3_FXL_OPF = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:lector:corpus:epub3-fixed-layout</dc:identifier>
    <dc:title>Synthetic EPUB3 Fixed Layout</dc:title>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
    <meta property="rendition:layout">pre-paginated</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="p1" href="page1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="p1"/>
  </spine>
</package>
`;

const EPUB3_FXL_NAV = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en">
  <head><title>Contents</title></head>
  <body>
    <nav epub:type="toc"><ol><li><a href="page1.xhtml">Page 1</a></li></ol></nav>
  </body>
</html>
`;

const EPUB3_FXL_PAGE = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
  <head>
    <title>Page 1</title>
    <meta name="viewport" content="width=600, height=800"/>
  </head>
  <body><p>Fixed layout pre-paginated synthetic page.</p></body>
</html>
`;

function createTextLayerPdf() {
  const s1 = "BT /F1 14 Tf 72 720 Td (Lector Synthetic PDF Page One) Tj ET";
  const s2 = "BT /F1 14 Tf 72 720 Td (Lector Synthetic PDF Page Two) Tj ET";
  return buildPdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${s1.length} >>\nstream\n${s1}\nendstream`,
    `<< /Length ${s2.length} >>\nstream\n${s2}\nendstream`,
  ]);
}

function createRotatedCroppedPdf() {
  const s1 = "BT /F1 14 Tf 72 720 Td (Rotated 90 Degrees With CropBox) Tj ET";
  return buildPdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /CropBox [36 36 576 756] /Rotate 90 /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${s1.length} >>\nstream\n${s1}\nendstream`,
  ]);
}

function createScannedImageOnlyPdf() {
  const draw = "q 200 0 0 200 72 520 cm /Im1 Do Q";
  const imgData = Buffer.from([0x80]);
  return buildPdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>",
    Buffer.concat([
      Buffer.from(
        "<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>\nstream\n",
        "latin1",
      ),
      imgData,
      Buffer.from("\nendstream", "latin1"),
    ]),
    `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`,
  ]);
}

function createEpubBase(opf = EPUB3_OPF, extraEntries = []) {
  return buildZip([
    { name: "mimetype", data: "application/epub+zip", store: true },
    { name: "META-INF/container.xml", data: CONTAINER_XML },
    { name: "OEBPS/content.opf", data: opf },
    ...extraEntries,
  ]);
}

/** @type {Array<{ id: string; file: string; format: string; kind: "valid" | "edge" | "adversarial"; expectedOutcome: "accept" | "reject" | "sanitize"; expectedErrorCode?: string; notes: string; data: Buffer }>} */
const fixtures = [
  {
    id: "txt-utf8-basic",
    file: "txt-utf8-basic.txt",
    format: "txt",
    kind: "valid",
    expectedOutcome: "accept",
    notes: "Plain UTF-8 LF text fixture with two paragraphs.",
    data: Buffer.from(
      "Lector Synthetic Text Fixture\n\nParagraph one verifies UTF-8 decoding and progress tracking.\nParagraph two provides additional selectable text.\n",
      "utf8",
    ),
  },
  {
    id: "txt-utf8-bom-crlf-unicode",
    file: "txt-utf8-bom-crlf-unicode.txt",
    format: "txt",
    kind: "edge",
    expectedOutcome: "accept",
    notes: "UTF-8 BOM, CRLF line endings, Devanagari script, and emoji.",
    data: Buffer.from(
      "\uFEFFLector Unicode Fixture\r\nनमस्ते दुनिया\r\nReading test 📖✨\r\nLine endings use CRLF.\r\n",
      "utf8",
    ),
  },
  {
    id: "html-basic",
    file: "html-basic.html",
    format: "html",
    kind: "valid",
    expectedOutcome: "accept",
    notes: "Safe semantic HTML document with headings, paragraphs, list, and anchor.",
    data: Buffer.from(
      `<!DOCTYPE html>\n<html lang="en">\n  <head><meta charset="utf-8"><title>Synthetic HTML</title></head>\n  <body>\n    <h1>Synthetic HTML Fixture</h1>\n    <p>Safe paragraph for reader rendering tests.</p>\n    <ul>\n      <li>First item</li>\n      <li><a href="#end">Jump to end</a></li>\n    </ul>\n    <p id="end">End of synthetic HTML fixture.</p>\n  </body>\n</html>\n`,
      "utf8",
    ),
  },
  {
    id: "pdf-text-layer",
    file: "pdf-text-layer.pdf",
    format: "pdf",
    kind: "valid",
    expectedOutcome: "accept",
    notes: "Two-page valid PDF with extractable Helvetica text operators.",
    data: createTextLayerPdf(),
  },
  {
    id: "pdf-rotated-cropped",
    file: "pdf-rotated-cropped.pdf",
    format: "pdf",
    kind: "edge",
    expectedOutcome: "accept",
    notes: "Valid PDF with /Rotate 90 and /CropBox for normalized coordinate checks.",
    data: createRotatedCroppedPdf(),
  },
  {
    id: "pdf-scanned-image-only",
    file: "pdf-scanned-image-only.pdf",
    format: "pdf",
    kind: "edge",
    expectedOutcome: "accept",
    notes: "Valid PDF containing a 1x1 image XObject and zero text operators.",
    data: createScannedImageOnlyPdf(),
  },
  {
    id: "epub3-reflow-nested-toc",
    file: "epub3-reflow-nested-toc.epub",
    format: "epub",
    kind: "valid",
    expectedOutcome: "accept",
    notes: "Valid EPUB3 with stored mimetype first, nested nav.xhtml, two chapters, and 1x1 PNG.",
    data: createEpubBase(EPUB3_OPF, [
      { name: "OEBPS/nav.xhtml", data: EPUB3_NAV },
      { name: "OEBPS/chapter1.xhtml", data: EPUB3_CH1 },
      { name: "OEBPS/chapter2.xhtml", data: EPUB3_CH2 },
      { name: "OEBPS/pixel.png", data: TINY_PNG, store: true },
    ]),
  },
  {
    id: "epub2-minimal",
    file: "epub2-minimal.epub",
    format: "epub",
    kind: "valid",
    expectedOutcome: "accept",
    notes: "Minimal valid EPUB2 using NCX navigation map.",
    data: createEpubBase(EPUB2_OPF, [
      { name: "OEBPS/toc.ncx", data: EPUB2_NCX },
      { name: "OEBPS/chapter1.xhtml", data: EPUB3_CH1 },
    ]),
  },
  {
    id: "epub3-fixed-layout",
    file: "epub3-fixed-layout.epub",
    format: "epub",
    kind: "edge",
    expectedOutcome: "accept",
    notes: "Valid EPUB3 declaring rendition:layout pre-paginated.",
    data: createEpubBase(EPUB3_FXL_OPF, [
      { name: "OEBPS/nav.xhtml", data: EPUB3_FXL_NAV },
      { name: "OEBPS/page1.xhtml", data: EPUB3_FXL_PAGE },
    ]),
  },
  {
    id: "adv-zip-bomb-ratio",
    file: "adv-zip-bomb-ratio.epub",
    format: "epub",
    kind: "adversarial",
    expectedOutcome: "reject",
    expectedErrorCode: "ZIP_BOMB_RATIO",
    notes: "Inert 2 MB zero-filled entry compressed >100:1 (~2 KB) to verify bomb ratio guard.",
    data: createEpubBase(EPUB3_OPF, [
      { name: "OEBPS/nav.xhtml", data: EPUB3_NAV },
      { name: "OEBPS/chapter1.xhtml", data: EPUB3_CH1 },
      { name: "OEBPS/zeros.bin", data: Buffer.alloc(2 * 1024 * 1024, 0) },
    ]),
  },
  {
    id: "adv-path-traversal",
    file: "adv-path-traversal.epub",
    format: "epub",
    kind: "adversarial",
    expectedOutcome: "reject",
    expectedErrorCode: "UNSAFE_ARCHIVE_PATH",
    notes: "Inert archive entry named ../evil.txt to verify Zip Slip rejection.",
    data: createEpubBase(EPUB3_OPF, [
      { name: "OEBPS/nav.xhtml", data: EPUB3_NAV },
      { name: "../evil.txt", data: "inert traversal payload" },
    ]),
  },
  {
    id: "adv-xxe-container",
    file: "adv-xxe-container.epub",
    format: "epub",
    kind: "adversarial",
    expectedOutcome: "reject",
    expectedErrorCode: "UNSAFE_XML_ENTITY",
    notes:
      "META-INF/container.xml declares <!DOCTYPE foo [<!ENTITY xxe ...>]>; inert XML guard test.",
    data: buildZip([
      { name: "mimetype", data: "application/epub+zip", store: true },
      {
        name: "META-INF/container.xml",
        data: `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE foo [<!ENTITY xxe "bar">]>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>\n`,
      },
      { name: "OEBPS/content.opf", data: EPUB3_OPF },
      { name: "OEBPS/nav.xhtml", data: EPUB3_NAV },
    ]),
  },
  {
    id: "adv-drm-encrypted",
    file: "adv-drm-encrypted.epub",
    format: "epub",
    kind: "adversarial",
    expectedOutcome: "reject",
    expectedErrorCode: "DRM_PROTECTED",
    notes: "META-INF/encryption.xml references chapter XHTML content entry.",
    data: createEpubBase(EPUB3_OPF, [
      {
        name: "META-INF/encryption.xml",
        data: `<?xml version="1.0" encoding="UTF-8"?>\n<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><EncryptedData xmlns="http://www.w3.org/2001/04/xmlenc#"><CipherData><CipherReference URI="OEBPS/chapter1.xhtml"/></CipherData></EncryptedData></encryption>\n`,
      },
      { name: "OEBPS/nav.xhtml", data: EPUB3_NAV },
      { name: "OEBPS/chapter1.xhtml", data: EPUB3_CH1 },
    ]),
  },
  {
    id: "adv-xss-script-html",
    file: "adv-xss-script.html",
    format: "html",
    kind: "adversarial",
    expectedOutcome: "sanitize",
    notes: "Inert XSS test with <script>, onerror, javascript: href, and external <img>/<link>.",
    data: Buffer.from(
      `<!DOCTYPE html>\n<html lang="en">\n  <head>\n    <title>XSS Test</title>\n    <link rel="stylesheet" href="https://example.invalid/evil.css">\n  </head>\n  <body>\n    <p>Harmless visible text.</p>\n    <script>window.__xss = true;</script>\n    <img src="https://example.invalid/track.png" onerror="window.__xss = true" alt="x">\n    <!-- biome-ignore lint/a11y/useValidAnchor: intentional adversarial XSS fixture -->\n    <!-- biome-ignore lint/security/noScriptUrl: intentional adversarial XSS fixture -->\n    <a href="javascript:window.__xss=true">Click</a>\n  </body>\n</html>\n`,
      "utf8",
    ),
  },
  {
    id: "adv-xss-script-epub",
    file: "adv-xss-script.epub",
    format: "epub",
    kind: "adversarial",
    expectedOutcome: "sanitize",
    notes: "EPUB3 spine item containing <script>, onload, and external URL.",
    data: createEpubBase(EPUB3_OPF, [
      { name: "OEBPS/nav.xhtml", data: EPUB3_NAV },
      {
        name: "OEBPS/chapter1.xhtml",
        data: `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" lang="en">\n  <head><title>XSS Chapter</title></head>\n  <body onload="window.__xss = true">\n    <h1>XSS Test Chapter</h1>\n    <script>window.__xss = true;</script>\n    <p><img src="https://example.invalid/beacon.png" alt="beacon"/></p>\n  </body>\n</html>\n`,
      },
      { name: "OEBPS/chapter2.xhtml", data: EPUB3_CH2 },
      { name: "OEBPS/pixel.png", data: TINY_PNG, store: true },
    ]),
  },
  {
    id: "adv-disguised-exe-as-pdf",
    file: "adv-disguised-exe-as.pdf",
    format: "pdf",
    kind: "adversarial",
    expectedOutcome: "reject",
    expectedErrorCode: "INVALID_MAGIC_BYTES",
    notes: "Inert MZ stub bytes disguised with .pdf extension.",
    data: Buffer.concat([Buffer.from("MZ\x90\x00\x03\x00\x00\x00", "latin1"), Buffer.alloc(32, 0)]),
  },
  {
    id: "adv-disguised-html-as-pdf",
    file: "adv-disguised-html-as.pdf",
    format: "pdf",
    kind: "adversarial",
    expectedOutcome: "reject",
    expectedErrorCode: "INVALID_MAGIC_BYTES",
    notes: "HTML document disguised with .pdf extension.",
    data: Buffer.from("<html><body><p>Not a PDF</p></body></html>\n", "utf8"),
  },
  {
    id: "adv-truncated-epub",
    file: "adv-truncated.epub",
    format: "epub",
    kind: "adversarial",
    expectedOutcome: "reject",
    expectedErrorCode: "CORRUPT_ARCHIVE",
    notes: "Truncated ZIP archive missing central directory and EOCD.",
    data: createEpubBase(EPUB3_OPF, [{ name: "OEBPS/nav.xhtml", data: EPUB3_NAV }]).subarray(0, 64),
  },
  {
    id: "adv-truncated-pdf",
    file: "adv-truncated.pdf",
    format: "pdf",
    kind: "adversarial",
    expectedOutcome: "reject",
    expectedErrorCode: "CORRUPT_PDF",
    notes: "Truncated PDF missing xref table and EOF marker.",
    data: Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog", "latin1"),
  },
  {
    id: "adv-binary-as-txt",
    file: "adv-binary-as.txt",
    format: "txt",
    kind: "adversarial",
    expectedOutcome: "reject",
    expectedErrorCode: "INVALID_TEXT_ENCODING",
    notes: "Binary bytes containing null bytes disguised as .txt.",
    data: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x00, 0x01, 0x00, 0x41, 0x00, 0x42]),
  },
];

const manifest = fixtures.map(({ data, ...entry }) => {
  const outPath = join(CORPUS_DIR, entry.file);
  writeFileSync(outPath, data);
  return {
    id: entry.id,
    file: entry.file,
    format: entry.format,
    kind: entry.kind,
    license: "CC0-1.0 synthetic",
    byteSize: data.length,
    expectedOutcome: entry.expectedOutcome,
    ...(entry.expectedErrorCode ? { expectedErrorCode: entry.expectedErrorCode } : {}),
    notes: entry.notes,
  };
});

writeFileSync(join(CORPUS_DIR, "MANIFEST.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
console.log(`Generated ${manifest.length} fixtures in ${CORPUS_DIR}`);
