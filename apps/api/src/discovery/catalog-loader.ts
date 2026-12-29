import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { DiscoveryCatalogPort } from "@lector/application";
import { type DiscoveryCatalog, validateDiscoveryCatalog } from "@lector/domain";
import { bundledDiscoveryCatalogJson } from "../config-data.js";

/**
 * Resolves the default `config/discovery-catalog.json` path relative to this module.
 * Works identically under `tsx` (`apps/api/src/discovery/`) and compiled output (`apps/api/dist/discovery/`).
 */
export function defaultDiscoveryCatalogPath(): string {
  return fileURLToPath(new URL("../../../../config/discovery-catalog.json", import.meta.url));
}

/**
 * Reads and strictly validates the discovery catalog JSON file.
 * Throws a descriptive error if the file is missing, unreadable, invalid JSON,
 * or fails `validateDiscoveryCatalog` (fail-closed).
 */
export function loadDiscoveryCatalogFromFile(
  filePath: string = defaultDiscoveryCatalogPath(),
): DiscoveryCatalog {
  let rawText: string;
  try {
    rawText = readFileSync(filePath, "utf8");
  } catch {
    throw new Error(`Failed to read discovery catalog file at ${filePath}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error(`Invalid JSON in discovery catalog file at ${filePath}`);
  }

  return validateDiscoveryCatalog(parsed);
}

/**
 * Creates a cached `DiscoveryCatalogPort` backed by a validated catalog.
 * When `filePath` is omitted, uses the statically bundled catalog JSON so it works
 * reliably in serverless runtimes without filesystem path assumptions.
 */
export function createFileDiscoveryCatalogPort(filePath?: string): DiscoveryCatalogPort {
  let cached: DiscoveryCatalog | undefined;
  return {
    getCatalog() {
      if (cached === undefined) {
        cached =
          filePath === undefined
            ? validateDiscoveryCatalog(bundledDiscoveryCatalogJson)
            : loadDiscoveryCatalogFromFile(filePath);
      }
      return cached;
    },
  };
}
