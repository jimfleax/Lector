import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createFileDiscoveryCatalogPort,
  defaultDiscoveryCatalogPath,
  loadDiscoveryCatalogFromFile,
} from "./catalog-loader.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("discovery catalog loader", () => {
  it("loads and validates the real config/discovery-catalog.json", async () => {
    const catalog = loadDiscoveryCatalogFromFile(defaultDiscoveryCatalogPath());
    expect(catalog.version.length).toBeGreaterThan(0);
    expect(catalog.interests.length).toBeGreaterThan(0);
    expect(catalog.suggestions.length).toBeGreaterThan(0);

    const port = createFileDiscoveryCatalogPort();
    const fromPort = await port.getCatalog();
    expect(fromPort).toEqual(catalog);
  });

  it("throws on missing file", () => {
    expect(() => loadDiscoveryCatalogFromFile("/nonexistent/discovery-catalog.json")).toThrow(
      /Failed to read discovery catalog file/,
    );
  });

  it("throws on invalid JSON", () => {
    const dir = mkdtempSync(join(tmpdir(), "lector-catalog-"));
    tempDirs.push(dir);
    const badPath = join(dir, "bad.json");
    writeFileSync(badPath, "{invalid json", "utf8");
    expect(() => loadDiscoveryCatalogFromFile(badPath)).toThrow(
      /Invalid JSON in discovery catalog file/,
    );
  });

  it("throws when schema validation fails", () => {
    const dir = mkdtempSync(join(tmpdir(), "lector-catalog-"));
    tempDirs.push(dir);
    const badPath = join(dir, "invalid-schema.json");
    writeFileSync(
      badPath,
      JSON.stringify({ version: "1", updatedAt: "2026-12-28T00:00:00.000Z", interests: [] }),
      "utf8",
    );
    expect(() => loadDiscoveryCatalogFromFile(badPath)).toThrow(/at least one interest/i);
  });
});
