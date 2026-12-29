import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadDesktopRuntimeConfig } from "./runtime-config.js";

const WRITE_SCRIPT = resolve(import.meta.dirname, "../../scripts/write-runtime-config.mjs");

describe("loadDesktopRuntimeConfig", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "lector-runtime-config-"));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("returns empty object when config file is missing and env is unset", () => {
    expect(loadDesktopRuntimeConfig(join(tempDir, "missing.json"), {})).toEqual({});
  });

  it("ignores malformed JSON gracefully", () => {
    const configPath = join(tempDir, "runtime-config.json");
    writeFileSync(configPath, "{not valid json", "utf8");
    expect(loadDesktopRuntimeConfig(configPath, {})).toEqual({});
  });

  it("loads valid webOrigin and apiOrigin from config file", () => {
    const configPath = join(tempDir, "runtime-config.json");
    writeFileSync(
      configPath,
      JSON.stringify({
        webOrigin: "https://lector.example",
        apiOrigin: "https://api.lector.example",
      }),
      "utf8",
    );
    expect(loadDesktopRuntimeConfig(configPath, {})).toEqual({
      webOrigin: "https://lector.example",
      apiOrigin: "https://api.lector.example",
    });
  });

  it("lets env vars override file values and accepts loopback http", () => {
    const configPath = join(tempDir, "runtime-config.json");
    writeFileSync(
      configPath,
      JSON.stringify({
        webOrigin: "https://lector.example",
        apiOrigin: "https://api.lector.example",
      }),
      "utf8",
    );
    expect(
      loadDesktopRuntimeConfig(configPath, {
        LECTOR_WEB_ORIGIN: "http://localhost:5173/",
        LECTOR_API_ORIGIN: "http://127.0.0.1:3001/api/v1",
      }),
    ).toEqual({
      webOrigin: "http://localhost:5173",
      apiOrigin: "http://127.0.0.1:3001",
    });
  });

  it("drops invalid non-https non-loopback origins safely", () => {
    const configPath = join(tempDir, "runtime-config.json");
    writeFileSync(
      configPath,
      JSON.stringify({
        webOrigin: "http://evil.example",
        apiOrigin: "ftp://api.example",
      }),
      "utf8",
    );
    expect(loadDesktopRuntimeConfig(configPath, {})).toEqual({});
    expect(
      loadDesktopRuntimeConfig(configPath, {
        LECTOR_WEB_ORIGIN: "http://evil.example",
        LECTOR_API_ORIGIN: "javascript:alert(1)",
      }),
    ).toEqual({});
  });
});

describe("write-runtime-config.mjs", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "lector-write-rc-"));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("writes {} when env vars are unset", () => {
    const outPath = join(tempDir, "runtime-config.json");
    execFileSync(process.execPath, [WRITE_SCRIPT, outPath], {
      env: { PATH: process.env.PATH ?? "" },
    });
    expect(JSON.parse(readFileSync(outPath, "utf8"))).toEqual({});
  });

  it("normalizes valid origins to pure origin without trailing slash or path", () => {
    const outPath = join(tempDir, "runtime-config.json");
    execFileSync(process.execPath, [WRITE_SCRIPT, outPath], {
      env: {
        PATH: process.env.PATH ?? "",
        LECTOR_WEB_ORIGIN: "https://lector.example/",
        LECTOR_API_ORIGIN: "https://api.lector.example/api/v1",
      },
    });
    expect(JSON.parse(readFileSync(outPath, "utf8"))).toEqual({
      webOrigin: "https://lector.example",
      apiOrigin: "https://api.lector.example",
    });
  });

  it("fails on invalid origin", () => {
    const outPath = join(tempDir, "runtime-config.json");
    expect(() =>
      execFileSync(process.execPath, [WRITE_SCRIPT, outPath], {
        env: {
          PATH: process.env.PATH ?? "",
          LECTOR_WEB_ORIGIN: "http://insecure.example",
        },
        stdio: "pipe",
      }),
    ).toThrow();
  });
});
