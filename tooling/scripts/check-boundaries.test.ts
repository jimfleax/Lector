import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const CONFIG_PATH = join(REPO_ROOT, ".dependency-cruiser.cjs");
const DEPCRUISE_BIN = join(REPO_ROOT, "node_modules/dependency-cruiser/bin/dependency-cruiser.mjs");

interface DepcruiseViolation {
  from: string;
  to: string;
  rule: {
    name: string;
    severity: string;
  };
}

interface DepcruiseReport {
  summary: {
    violations: DepcruiseViolation[];
    error: number;
    warn: number;
    advisedExitCode: number;
  };
}

interface RunResult {
  status: number | null;
  advisedExitCode: number;
  stdout: string;
  stderr: string;
  violations: DepcruiseViolation[];
}

function runDepcruise(cwd: string, targets: string[]): RunResult {
  const result = spawnSync(
    process.execPath,
    [DEPCRUISE_BIN, "--config", CONFIG_PATH, "--output-type", "json", ...targets],
    {
      cwd,
      encoding: "utf8",
    },
  );

  const report = result.stdout.trim() ? (JSON.parse(result.stdout) as DepcruiseReport) : undefined;
  return {
    status: result.status,
    advisedExitCode: report?.summary.advisedExitCode ?? 0,
    stdout: result.stdout,
    stderr: result.stderr,
    violations: report?.summary.violations ?? [],
  };
}

function runDepcruiseExitCode(cwd: string, targets: string[]): number | null {
  return spawnSync(process.execPath, [DEPCRUISE_BIN, "--config", CONFIG_PATH, ...targets], {
    cwd,
    encoding: "utf8",
  }).status;
}

function writeFile(root: string, relPath: string, content: string): void {
  const absPath = join(root, relPath);
  mkdirSync(dirname(absPath), { recursive: true });
  writeFileSync(absPath, content, "utf8");
}

function stubNodeModule(root: string, name: string): void {
  const pkgDir = join(root, "node_modules", name);
  mkdirSync(pkgDir, { recursive: true });
  writeFileSync(
    join(pkgDir, "package.json"),
    JSON.stringify({ name, version: "0.0.0", main: "index.js" }),
    "utf8",
  );
  writeFileSync(join(pkgDir, "index.js"), "module.exports = {};\n", "utf8");
}

function stubWorkspacePackage(root: string, scopeName: string, relPkgDir: string): void {
  const targetDir = join(root, relPkgDir);
  writeFile(root, `${relPkgDir}/src/index.ts`, "export const stub = true;\n");
  writeFile(
    root,
    `${relPkgDir}/package.json`,
    JSON.stringify({
      name: scopeName,
      version: "0.0.0",
      main: "./src/index.ts",
      types: "./src/index.ts",
    }),
  );
  const linkPath = join(root, "node_modules", scopeName);
  mkdirSync(dirname(linkPath), { recursive: true });
  symlinkSync(targetDir, linkPath, "dir");
}

function ruleNames(result: RunResult): string[] {
  return result.violations.map((v) => v.rule.name);
}

describe("dependency-cruiser boundary enforcement", () => {
  const tempDirs: string[] = [];

  function createWorkspace(): string {
    const dir = mkdtempSync(join(tmpdir(), "lector-boundaries-"));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("passes on the real repository with zero violations", () => {
    const result = runDepcruise(REPO_ROOT, ["apps", "packages"]);

    expect(result.status).toBe(0);
    expect(result.advisedExitCode).toBe(0);
    expect(result.violations).toEqual([]);
  });

  it("flags domain-no-infra when packages/domain imports mongoose, hono, or node:crypto", () => {
    const ws = createWorkspace();
    stubNodeModule(ws, "mongoose");
    stubNodeModule(ws, "hono");
    writeFile(
      ws,
      "packages/domain/src/bad.ts",
      [
        'import "mongoose";',
        'import "hono";',
        'import "node:crypto";',
        "export const bad = true;",
        "",
      ].join("\n"),
    );

    const result = runDepcruise(ws, ["packages/domain"]);

    expect(result.advisedExitCode).toBeGreaterThan(0);
    expect(result.violations.filter((v) => v.rule.name === "domain-no-infra")).toHaveLength(3);
    expect(runDepcruiseExitCode(ws, ["packages/domain"])).not.toBe(0);
  });

  it("flags application-no-frameworks when packages/application imports hono or node:fs", () => {
    const ws = createWorkspace();
    stubNodeModule(ws, "hono");
    writeFile(
      ws,
      "packages/application/src/bad.ts",
      ['import "hono";', 'import "node:fs";', "export const bad = true;", ""].join("\n"),
    );

    const result = runDepcruise(ws, ["packages/application"]);

    expect(result.advisedExitCode).toBeGreaterThan(0);
    expect(
      result.violations.filter((v) => v.rule.name === "application-no-frameworks"),
    ).toHaveLength(2);
  });

  it("flags contracts-pure-zod when packages/contracts imports node:crypto or a non-zod package", () => {
    const ws = createWorkspace();
    stubNodeModule(ws, "lodash");
    writeFile(
      ws,
      "packages/contracts/src/bad.ts",
      ['import "node:crypto";', 'import "lodash";', "export const bad = true;", ""].join("\n"),
    );

    const result = runDepcruise(ws, ["packages/contracts"]);

    expect(result.advisedExitCode).toBeGreaterThan(0);
    expect(result.violations.filter((v) => v.rule.name === "contracts-pure-zod")).toHaveLength(2);
  });

  it("flags web-ui-no-backend-or-secrets when apps/web imports @lector/persistence", () => {
    const ws = createWorkspace();
    stubWorkspacePackage(ws, "@lector/persistence", "packages/persistence");
    writeFile(
      ws,
      "apps/web/src/bad.ts",
      ['import "@lector/persistence";', "export const bad = true;", ""].join("\n"),
    );

    const result = runDepcruise(ws, ["apps/web"]);

    expect(result.advisedExitCode).toBeGreaterThan(0);
    expect(ruleNames(result)).toContain("web-ui-no-backend-or-secrets");
  });

  it("flags reader-sync-no-electron-db when packages/reader-core imports electron", () => {
    const ws = createWorkspace();
    stubNodeModule(ws, "electron");
    writeFile(
      ws,
      "packages/reader-core/src/bad.ts",
      ['import "electron";', "export const bad = true;", ""].join("\n"),
    );

    const result = runDepcruise(ws, ["packages/reader-core"]);

    expect(result.advisedExitCode).toBeGreaterThan(0);
    expect(ruleNames(result)).toContain("reader-sync-no-electron-db");
  });

  it("flags no-packages-importing-apps when packages/domain imports apps/api/src/app", () => {
    const ws = createWorkspace();
    writeFile(ws, "apps/api/src/app.ts", "export const app = {};\n");
    writeFile(
      ws,
      "packages/domain/src/bad-app.ts",
      ['import "../../../apps/api/src/app";', "export const bad = true;", ""].join("\n"),
    );

    const result = runDepcruise(ws, ["packages/domain", "apps/api"]);

    expect(result.advisedExitCode).toBeGreaterThan(0);
    expect(ruleNames(result)).toContain("no-packages-importing-apps");
  });

  it("flags no-cycles when packages/domain/src/a.ts and b.ts import each other", () => {
    const ws = createWorkspace();
    writeFile(
      ws,
      "packages/domain/src/a.ts",
      ['import { b } from "./b";', "export const a = b;", ""].join("\n"),
    );
    writeFile(
      ws,
      "packages/domain/src/b.ts",
      ['import { a } from "./a";', "export const b = a;", ""].join("\n"),
    );

    const result = runDepcruise(ws, ["packages/domain"]);

    expect(result.advisedExitCode).toBeGreaterThan(0);
    expect(ruleNames(result)).toContain("no-cycles");
  });
});
