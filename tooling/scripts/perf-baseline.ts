/**
 * Zero-dependency local performance baseline script.
 * Usage: pnpm exec tsx tooling/scripts/perf-baseline.ts
 *
 * Measures:
 * - apps/web/dist asset sizes (JS, CSS, worker files) in raw bytes (if built)
 * - apps/api/dist JS bundle size in raw bytes (if built)
 * - Domain micro-benchmarks against real config/*.json files
 *
 * Never fails if dist/ directories are missing (marks them "skipped").
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import {
  escapeCsvCell,
  escapeHtml,
  rankDiscoverySuggestions,
  validateAiAllowlist,
  validateDiscoveryCatalog,
} from "../../packages/domain/src/index.js";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "../..");
const ITERATIONS = 1000;

interface FileEntry {
  path: string;
  bytes: number;
}

function walkFiles(dir: string, out: FileEntry[] = []): FileEntry[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.isFile()) {
      out.push({ path: full, bytes: statSync(full).size });
    }
  }
  return out;
}

function measureWebDist(): Record<string, unknown> {
  const distDir = join(REPO_ROOT, "apps/web/dist");
  if (!existsSync(distDir)) {
    return { status: "skipped", reason: "apps/web/dist not found" };
  }
  const files = walkFiles(distDir);
  let jsBytes = 0;
  let jsCount = 0;
  let cssBytes = 0;
  let cssCount = 0;
  let workerBytes = 0;
  let workerCount = 0;
  let totalBytes = 0;

  for (const file of files) {
    totalBytes += file.bytes;
    const ext = extname(file.path).toLowerCase();
    const isWorker = /worker/i.test(file.path) && (ext === ".js" || ext === ".mjs");
    if (isWorker) {
      workerBytes += file.bytes;
      workerCount += 1;
    } else if (ext === ".js" || ext === ".mjs") {
      jsBytes += file.bytes;
      jsCount += 1;
    } else if (ext === ".css") {
      cssBytes += file.bytes;
      cssCount += 1;
    }
  }

  return {
    status: "measured",
    totalFiles: files.length,
    totalBytes,
    js: { files: jsCount, bytes: jsBytes },
    css: { files: cssCount, bytes: cssBytes },
    workers: { files: workerCount, bytes: workerBytes },
  };
}

function measureApiDist(): Record<string, unknown> {
  const distDir = join(REPO_ROOT, "apps/api/dist");
  if (!existsSync(distDir)) {
    return { status: "skipped", reason: "apps/api/dist not found" };
  }
  const files = walkFiles(distDir);
  let jsBytes = 0;
  let jsCount = 0;
  let totalBytes = 0;

  for (const file of files) {
    totalBytes += file.bytes;
    const ext = extname(file.path).toLowerCase();
    if (ext === ".js" || ext === ".mjs" || ext === ".cjs") {
      jsBytes += file.bytes;
      jsCount += 1;
    }
  }

  return {
    status: "measured",
    totalFiles: files.length,
    totalBytes,
    js: { files: jsCount, bytes: jsBytes },
  };
}

function bench(name: string, iterations: number, fn: () => unknown): Record<string, unknown> {
  // Warmup
  fn();
  const start = performance.now();
  let last: unknown;
  for (let i = 0; i < iterations; i += 1) {
    last = fn();
  }
  const elapsedMs = performance.now() - start;
  // Prevent dead-code elimination
  if (last === Symbol.for("__never__")) {
    throw new Error("unreachable");
  }
  return {
    name,
    iterations,
    totalMs: Number(elapsedMs.toFixed(3)),
    avgUs: Number(((elapsedMs * 1000) / iterations).toFixed(3)),
  };
}

function main(): void {
  const allowlistRaw = JSON.parse(
    readFileSync(join(REPO_ROOT, "config/ai-allowlist.json"), "utf8"),
  ) as unknown;
  const catalogRaw = JSON.parse(
    readFileSync(join(REPO_ROOT, "config/discovery-catalog.json"), "utf8"),
  ) as unknown;

  const now = new Date("2026-12-28T00:00:00.000Z");
  const validatedCatalog = validateDiscoveryCatalog(catalogRaw);
  const sampleInterests = validatedCatalog.interests.slice(0, 3).map((i) => i.id);

  const csvSample = "=cmd|'/C calc'!A0,\"quoted\",value\nline2";
  const htmlSample = `<script>alert("xss")</script> & 'single' "double"`;

  const benchmarks = [
    bench("validateAiAllowlist", ITERATIONS, () => validateAiAllowlist(allowlistRaw, now)),
    bench("validateDiscoveryCatalog", ITERATIONS, () => validateDiscoveryCatalog(catalogRaw)),
    bench("escapeCsvCell", ITERATIONS, () => escapeCsvCell(csvSample)),
    bench("escapeHtml", ITERATIONS, () => escapeHtml(htmlSample)),
    bench("rankDiscoverySuggestions", ITERATIONS, () =>
      rankDiscoverySuggestions(validatedCatalog, sampleInterests, 10),
    ),
  ];

  const report = {
    generatedAt: new Date().toISOString(),
    nodeVersion: process.version,
    platform: `${process.platform}/${process.arch}`,
    bundles: {
      web: measureWebDist(),
      api: measureApiDist(),
    },
    benchmarks,
  };

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

main();
