import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  canonicalizeJson,
  runGenerateOpenApi,
  serializeOpenApiDocument,
} from "./generate-openapi.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("generate-openapi", () => {
  it("canonicalizes nested object keys recursively while keeping array order", () => {
    const input = {
      z: 1,
      a: {
        d: "x",
        b: [{ y: 2, a: 1 }, "keep"],
      },
    };
    expect(JSON.stringify(canonicalizeJson(input))).toBe(
      JSON.stringify({
        a: {
          b: [{ a: 1, y: 2 }, "keep"],
          d: "x",
        },
        z: 1,
      }),
    );
  });

  it("serializes deterministically with 2-space indent and trailing newline", () => {
    const first = serializeOpenApiDocument();
    const second = serializeOpenApiDocument();
    expect(first).toBe(second);
    expect(first.endsWith("\n")).toBe(true);

    const parsed = JSON.parse(first) as {
      openapi: string;
      paths: Record<string, unknown>;
    };
    expect(parsed.openapi).toBe("3.1.0");
    expect(Object.keys(parsed.paths)).toEqual([
      "/api/v1/ai/capabilities",
      "/api/v1/ai/requests",
      "/api/v1/ai/usage",
      "/api/v1/annotations",
      "/api/v1/annotations/{annotationId}",
      "/api/v1/auth/google",
      "/api/v1/auth/google/desktop-exchange",
      "/api/v1/auth/logout",
      "/api/v1/auth/session",
      "/api/v1/auth/session/refresh",
      "/api/v1/books",
      "/api/v1/books/{bookId}",
      "/api/v1/books/{bookId}/annotations",
      "/api/v1/books/{bookId}/preferences",
      "/api/v1/books/{bookId}/progress",
      "/api/v1/books/{bookId}/review",
      "/api/v1/catalog/items/{catalogId}/download",
      "/api/v1/catalog/items/{catalogId}/import",
      "/api/v1/catalog/search",
      "/api/v1/catalog/suggestions",
      "/api/v1/collections",
      "/api/v1/collections/{collectionId}",
      "/api/v1/collections/{collectionId}/books/{bookId}",
      "/api/v1/discover/suggestions",
      "/api/v1/health",
      "/api/v1/health/live",
      "/api/v1/health/ready",
      "/api/v1/integrations/google-drive/books/{bookId}/download-ticket",
      "/api/v1/integrations/google-drive/books/{bookId}/upload",
      "/api/v1/integrations/google-drive/connect",
      "/api/v1/integrations/google-drive/connection",
      "/api/v1/integrations/google-drive/downloads/{ticket}",
      "/api/v1/integrations/google-drive/files/{fileId}",
      "/api/v1/integrations/google-drive/folder/ensure",
      "/api/v1/integrations/google-drive/imports",
      "/api/v1/integrations/google-drive/status",
      "/api/v1/interests",
      "/api/v1/reading-activity",
      "/api/v1/reading-goals",
      "/api/v1/reading-sessions",
      "/api/v1/reading-sessions/{sessionId}",
      "/api/v1/sync/conflicts",
      "/api/v1/sync/conflicts/{conflictId}/resolve",
      "/api/v1/sync/pull",
      "/api/v1/sync/push",
      "/api/v1/sync/status",
      "/api/v1/users/me",
      "/api/v1/users/me/deletion",
      "/api/v1/users/me/deletion/resume",
      "/api/v1/users/me/export",
      "/api/v1/users/me/privacy",
      "/api/v1/vocabulary",
      "/api/v1/vocabulary/{entryId}",
    ]);
  });

  it("exits 0 on matching --check and 1 on drifted file", () => {
    const dir = mkdtempSync(join(tmpdir(), "lector-openapi-"));
    tempDirs.push(dir);
    const outFile = join(dir, "openapi.json");

    expect(runGenerateOpenApi([], outFile)).toBe(0);
    const written = readFileSync(outFile, "utf8");
    expect(written).toBe(serializeOpenApiDocument());
    expect(runGenerateOpenApi(["--check"], outFile)).toBe(0);

    writeFileSync(outFile, `${written}\n`, "utf8");
    expect(runGenerateOpenApi(["--check"], outFile)).toBe(1);
  });
});
