import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AI_ALLOWLIST_SCHEMA_VERSION, type AiAllowlist, validateAiAllowlist } from "@lector/domain";
import type { MetadataLogger } from "../security/logger.js";

const DEFAULT_EMPTY_POLICY_VERSION = "v1-empty";

export interface LoadAiAllowlistOptions {
  readonly filePath?: string | undefined;
  readonly cwd?: string | undefined;
  readonly now?: Date | undefined;
  readonly logger?: MetadataLogger | undefined;
}

export function createEmptyAiAllowlist(
  policyVersion: string = DEFAULT_EMPTY_POLICY_VERSION,
): AiAllowlist {
  return {
    schemaVersion: AI_ALLOWLIST_SCHEMA_VERSION,
    policyVersion,
    entries: [],
  };
}

function getCandidateAllowlistPaths(cwd: string): string[] {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  return [
    path.resolve(cwd, "config/ai-allowlist.json"),
    path.resolve(cwd, "../../config/ai-allowlist.json"),
    path.resolve(moduleDir, "../../../../config/ai-allowlist.json"),
    path.resolve(moduleDir, "../../../config/ai-allowlist.json"),
  ];
}

function resolveAllowlistPath(options: LoadAiAllowlistOptions): string | null {
  if (options.filePath !== undefined) {
    return existsSync(options.filePath) ? options.filePath : null;
  }
  const cwd = options.cwd ?? process.cwd();
  for (const candidate of getCandidateAllowlistPaths(cwd)) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Loads and validates `config/ai-allowlist.json` fail-closed.
 * Returns an empty allowlist on missing/unreadable/invalid files with metadata-only warnings;
 * never throws or crashes API startup.
 */
export function loadAiAllowlist(options: LoadAiAllowlistOptions = {}): AiAllowlist {
  const now = options.now ?? new Date();
  const logger = options.logger;

  const resolvedPath = resolveAllowlistPath(options);
  if (resolvedPath === null) {
    logger?.warn("ai.allowlist.missing", {
      event: "ai.allowlist.missing",
      entryCount: 0,
    });
    return createEmptyAiAllowlist();
  }

  let rawText: string;
  try {
    rawText = readFileSync(resolvedPath, "utf8");
  } catch (error) {
    logger?.warn("ai.allowlist.read_failed", {
      event: "ai.allowlist.read_failed",
      errorName: error instanceof Error ? error.name : "UnknownError",
      entryCount: 0,
    });
    return createEmptyAiAllowlist();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    logger?.warn("ai.allowlist.invalid_json", {
      event: "ai.allowlist.invalid_json",
      entryCount: 0,
    });
    return createEmptyAiAllowlist();
  }

  const validation = validateAiAllowlist(parsed, now);
  if (!validation.ok) {
    logger?.warn("ai.allowlist.invalid_schema", {
      event: "ai.allowlist.invalid_schema",
      reason: validation.reason,
      entryCount: 0,
    });
    return createEmptyAiAllowlist();
  }

  return validation.value;
}
