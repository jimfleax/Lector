import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { OPENAPI_DOCUMENT_CONFIG, app } from "../../apps/api/src/app.js";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_OPENAPI_OUTPUT_PATH = resolve(
  SCRIPT_DIR,
  "../../packages/contracts/openapi/openapi.json",
);

export function canonicalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeJson(item));
  }
  if (value !== null && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = canonicalizeJson((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

export function serializeOpenApiDocument(): string {
  const doc = app.getOpenAPIDocument(OPENAPI_DOCUMENT_CONFIG);
  return `${JSON.stringify(canonicalizeJson(doc), null, 2)}\n`;
}

export function runGenerateOpenApi(
  args: string[] = [],
  outputPath: string = DEFAULT_OPENAPI_OUTPUT_PATH,
): number {
  const isCheck = args.includes("--check");
  const expected = serializeOpenApiDocument();

  if (isCheck) {
    if (!existsSync(outputPath)) {
      console.error(
        `OpenAPI artifact missing at ${outputPath}. Run \`pnpm openapi:generate\` to create it.`,
      );
      return 1;
    }
    const actual = readFileSync(outputPath, "utf8");
    if (actual !== expected) {
      console.error(
        `OpenAPI artifact drift detected at ${outputPath}. Run \`pnpm openapi:generate\` to update it.`,
      );
      return 1;
    }
    return 0;
  }

  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, expected, "utf8");
  return 0;
}

const isMainModule =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  const exitCode = runGenerateOpenApi(process.argv.slice(2));
  process.exitCode = exitCode;
}
