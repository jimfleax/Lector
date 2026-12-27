import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

interface ManifestEntry {
  id: string;
  file: string;
  format: string;
  kind: "valid" | "edge" | "adversarial";
  license: string;
  byteSize: number;
  expectedOutcome: "accept" | "reject" | "sanitize";
  expectedErrorCode?: string;
  notes: string;
}

const CORPUS_DIR = dirname(fileURLToPath(import.meta.url));
const MAX_FIXTURE_BYTES = 100 * 1024;
const VALID_KINDS = new Set(["valid", "edge", "adversarial"]);
const VALID_OUTCOMES = new Set(["accept", "reject", "sanitize"]);
const VALID_FORMATS = new Set(["txt", "html", "pdf", "epub"]);

function loadManifest(): ManifestEntry[] {
  const raw = readFileSync(join(CORPUS_DIR, "MANIFEST.json"), "utf8");
  return JSON.parse(raw) as ManifestEntry[];
}

describe("fixtures/corpus/MANIFEST.json", () => {
  const entries = loadManifest();

  it("contains unique ids and filenames", () => {
    expect(entries.length).toBeGreaterThanOrEqual(20);
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
    expect(new Set(entries.map((e) => e.file)).size).toBe(entries.length);
  });

  it("validates every fixture entry against disk and provenance rules", () => {
    for (const entry of entries) {
      const fullPath = join(CORPUS_DIR, entry.file);
      expect(existsSync(fullPath), `missing file: ${entry.file}`).toBe(true);

      const stat = statSync(fullPath);
      expect(stat.size, `byteSize mismatch for ${entry.file}`).toBe(entry.byteSize);
      expect(stat.size, `exceeds 100 KB: ${entry.file}`).toBeLessThanOrEqual(MAX_FIXTURE_BYTES);

      expect(entry.license, `invalid license for ${entry.id}`).toBe("CC0-1.0 synthetic");
      expect(VALID_FORMATS.has(entry.format), `invalid format for ${entry.id}`).toBe(true);
      expect(VALID_KINDS.has(entry.kind), `invalid kind for ${entry.id}`).toBe(true);
      expect(VALID_OUTCOMES.has(entry.expectedOutcome), `invalid outcome for ${entry.id}`).toBe(
        true,
      );
      expect(entry.notes.length, `empty notes for ${entry.id}`).toBeGreaterThan(0);

      if (entry.kind === "adversarial") {
        expect(["reject", "sanitize"]).toContain(entry.expectedOutcome);
      }
    }
  });
});
