import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { zipSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { IMPORT_LIMITS, ImportValidationError, validateImportFile } from "./import-validator.js";

interface ManifestEntry {
  id: string;
  file: string;
  format: "epub" | "pdf" | "txt" | "html";
  kind: "valid" | "edge" | "adversarial";
  license: string;
  byteSize: number;
  expectedOutcome: "accept" | "reject" | "sanitize";
  expectedErrorCode?: string;
  notes: string;
}

const CORPUS_DIR = resolve(import.meta.dirname, "../../../fixtures/corpus");
const MANIFEST: ManifestEntry[] = JSON.parse(
  readFileSync(resolve(CORPUS_DIR, "MANIFEST.json"), "utf8"),
);

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

function loadCorpusBytes(fileName: string): Uint8Array {
  const buf = readFileSync(resolve(CORPUS_DIR, fileName));
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function buildMinimalEpub(extraFiles: Record<string, Uint8Array> = {}): Uint8Array {
  return zipSync({
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
    ),
    "OEBPS/content.opf": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:test:epub</dc:identifier>
    <dc:title>Test EPUB</dc:title>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`,
    ),
    "OEBPS/ch1.xhtml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Ch1</title></head><body><p>Hello</p></body></html>`,
    ),
    ...extraFiles,
  });
}

describe("validateImportFile — corpus manifest", () => {
  for (const entry of MANIFEST) {
    it(`${entry.id} (${entry.expectedOutcome})`, async () => {
      const bytes = loadCorpusBytes(entry.file);

      if (entry.expectedOutcome === "reject") {
        let caught: unknown;
        try {
          await validateImportFile({ fileName: entry.file, bytes });
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(ImportValidationError);
        expect((caught as ImportValidationError).code).toBe(entry.expectedErrorCode);
        return;
      }

      const result = await validateImportFile({ fileName: entry.file, bytes });
      expect(result.format).toBe(entry.format);
      expect(result.byteLength).toBe(entry.byteSize);
      expect(result.contentFingerprint).toMatch(SHA256_HEX_RE);
    });
  }
});

describe("validateImportFile — additional security & edge checks", () => {
  it("rejects empty file", async () => {
    await expect(
      validateImportFile({ fileName: "empty.txt", bytes: new Uint8Array(0) }),
    ).rejects.toMatchObject({ code: "EMPTY_FILE" });
  });

  it("rejects unsupported extension", async () => {
    await expect(
      validateImportFile({ fileName: "book.mobi", bytes: strToU8("dummy") }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_FORMAT" });
  });

  it("rejects oversized TXT file", async () => {
    const oversized = new Uint8Array(IMPORT_LIMITS.maxTextFileBytes + 1).fill(0x61);
    await expect(
      validateImportFile({ fileName: "huge.txt", bytes: oversized }),
    ).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
  });

  it("rejects oversized PDF/EPUB file", async () => {
    const oversized = new Uint8Array(IMPORT_LIMITS.maxBinaryFileBytes + 1);
    oversized.set(strToU8("%PDF-1.4\n%%EOF"));
    await expect(
      validateImportFile({ fileName: "huge.pdf", bytes: oversized }),
    ).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
  });

  it("rejects ELF binary disguised as txt", async () => {
    const elf = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01]);
    await expect(validateImportFile({ fileName: "elf.txt", bytes: elf })).rejects.toMatchObject({
      code: "INVALID_TEXT_ENCODING",
    });
  });

  it("rejects MZ executable disguised as html", async () => {
    const mz = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e]);
    await expect(validateImportFile({ fileName: "fake.html", bytes: mz })).rejects.toMatchObject({
      code: "INVALID_MAGIC_BYTES",
    });
  });

  it("rejects PDF with /Encrypt dictionary as DRM_PROTECTED", async () => {
    const pdf = strToU8(
      "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R /Encrypt 2 0 R >>\n%%EOF\n",
    );
    await expect(validateImportFile({ fileName: "locked.pdf", bytes: pdf })).rejects.toMatchObject({
      code: "DRM_PROTECTED",
    });
  });

  it("allows EPUB encryption.xml containing only IDPF/Adobe font obfuscation", async () => {
    const epub = buildMinimalEpub({
      "OEBPS/fonts/sample.otf": new Uint8Array([0, 1, 2, 3]),
      "META-INF/encryption.xml": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"
            xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/>
    <enc:CipherData><enc:CipherReference URI="OEBPS/fonts/sample.otf"/></enc:CipherData>
  </enc:EncryptedData>
</encryption>`,
      ),
    });
    const result = await validateImportFile({ fileName: "fonts.epub", bytes: epub });
    expect(result.format).toBe("epub");
    expect(result.contentFingerprint).toMatch(SHA256_HEX_RE);
  });

  it("rejects duplicate case-insensitive archive paths", async () => {
    const epub = buildMinimalEpub({
      "OEBPS/CH1.XHTML": strToU8("<html/>"),
    });
    await expect(validateImportFile({ fileName: "dup.epub", bytes: epub })).rejects.toMatchObject({
      code: "DUPLICATE_ARCHIVE_PATH",
    });
  });

  it("rejects backslash archive path", async () => {
    const epub = buildMinimalEpub({
      "OEBPS\\bad.xhtml": strToU8("<html/>"),
    });
    await expect(
      validateImportFile({ fileName: "backslash.epub", bytes: epub }),
    ).rejects.toMatchObject({ code: "UNSAFE_ARCHIVE_PATH" });
  });

  it("rejects XXE entity declaration inside OPF", async () => {
    const epub = buildMinimalEpub({
      "OEBPS/content.opf": strToU8(
        `<?xml version="1.0"?>
<!DOCTYPE package [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata><dc:title>&xxe;</dc:title></metadata></package>`,
      ),
    });
    await expect(
      validateImportFile({ fileName: "xxe-opf.epub", bytes: epub }),
    ).rejects.toMatchObject({ code: "UNSAFE_XML_ENTITY" });
  });

  it("decodes HTML metadata entities in a single pass without double-unescaping (CS#14)", async () => {
    const html = strToU8(
      `<!doctype html><html><head><title>A &amp;amp; B &amp;lt;script&amp;gt; &amp;#60;b&amp;#62; &amp;#x3c;i&amp;#x3e; &lt;em&gt; &#39;ok&#39; &apos;y&apos; &quot;q&quot; &#x2014; &nbsp;</title></head><body><p>Hi</p></body></html>`,
    );
    const result = await validateImportFile({ fileName: "entities.html", bytes: html });
    expect(result.metadata?.title).toBe(
      `A &amp; B &lt;script&gt; &#60;b&#62; &#x3c;i&#x3e; <em> 'ok' 'y' "q" — &nbsp;`,
    );
  });

  it("decodes EPUB OPF metadata entities in a single pass (CS#14)", async () => {
    const epub = buildMinimalEpub({
      "OEBPS/content.opf": strToU8(
        `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:test:epub</dc:identifier>
    <dc:title>Book &amp;lt;Title&amp;gt; &amp;amp; More</dc:title>
    <dc:creator>Jane &amp;amp; John</dc:creator>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`,
      ),
    });
    const result = await validateImportFile({ fileName: "entities.epub", bytes: epub });
    expect(result.metadata?.title).toBe("Book &lt;Title&gt; &amp; More");
    expect(result.metadata?.authors).toEqual(["Jane &amp; John"]);
  });
});
