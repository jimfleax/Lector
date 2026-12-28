import { ValidationError } from "@lector/application";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { createFflateZipAdapter } from "./fflate-zip-adapter.js";

describe("createFflateZipAdapter", () => {
  it("builds a valid ZIP archive preserving entries and UTF-8 content", async () => {
    const adapter = createFflateZipAdapter();
    const binary = new Uint8Array([0, 1, 2, 3, 255]);
    const zipBytes = await adapter.buildZip([
      { path: "manifest.json", content: JSON.stringify({ ok: true }) },
      { path: "notes/annotations.md", content: "Café — résumé — 日本語" },
      { path: "bin/sample.bin", content: binary },
    ]);

    const unzipped = unzipSync(zipBytes);
    expect(Object.keys(unzipped).sort()).toEqual([
      "bin/sample.bin",
      "manifest.json",
      "notes/annotations.md",
    ]);
    expect(JSON.parse(strFromU8(unzipped["manifest.json"] as Uint8Array))).toEqual({ ok: true });
    expect(strFromU8(unzipped["notes/annotations.md"] as Uint8Array)).toBe(
      "Café — résumé — 日本語",
    );
    expect(unzipped["bin/sample.bin"]).toEqual(binary);
  });

  it("rejects archives exceeding maxArchiveBytes", async () => {
    const adapter = createFflateZipAdapter({ maxArchiveBytes: 64, compressionLevel: 0 });
    expect(() => adapter.buildZip([{ path: "large.txt", content: "a".repeat(200) }])).toThrow(
      ValidationError,
    );
  });

  it("rejects path traversal entries", () => {
    const adapter = createFflateZipAdapter();
    expect(() => adapter.buildZip([{ path: "../evil.txt", content: "nope" }])).toThrow(
      ValidationError,
    );
  });
});
