import { describe, expect, it } from "vitest";
import { getWebEnv, parseWebEnv, scanTextForSecretKeys } from "./env.js";

function buildTestMongoUri(
  protocol: "mongodb" | "mongodb+srv",
  username: string,
  password: string,
  hostAndPath: string,
): string {
  return [`${protocol}:`, "//", username, ":", password, "@", hostAndPath].join("");
}

describe("parseWebEnv", () => {
  it("defaults VITE_API_BASE_URL to same-origin /api/v1 and autoLoadSession to true when omitted or empty", () => {
    expect(parseWebEnv({})).toEqual({ apiBaseUrl: "/api/v1", autoLoadSession: true });
    expect(parseWebEnv({ VITE_API_BASE_URL: "" })).toEqual({
      apiBaseUrl: "/api/v1",
      autoLoadSession: true,
    });
    expect(parseWebEnv({ VITE_API_BASE_URL: "   " })).toEqual({
      apiBaseUrl: "/api/v1",
      autoLoadSession: true,
    });
  });

  it("accepts valid relative path and absolute http(s) URL for VITE_API_BASE_URL", () => {
    expect(parseWebEnv({ VITE_API_BASE_URL: "/api/v1" })).toEqual({
      apiBaseUrl: "/api/v1",
      autoLoadSession: true,
    });
    expect(parseWebEnv({ VITE_API_BASE_URL: "https://api.lector.example/api/v1" })).toEqual({
      apiBaseUrl: "https://api.lector.example/api/v1",
      autoLoadSession: true,
    });
    expect(parseWebEnv({ VITE_API_BASE_URL: "http://localhost:3001/api/v1" })).toEqual({
      apiBaseUrl: "http://localhost:3001/api/v1",
      autoLoadSession: true,
    });
  });

  it("rejects invalid VITE_API_BASE_URL values without echoing them", () => {
    const badValues = [
      "not-a-url",
      "ftp://files.example.com/api",
      "//evil.example.com/api",
      "javascript:alert(1)",
      "/api with spaces",
      123,
    ];

    for (const bad of badValues) {
      let caught: Error | undefined;
      try {
        parseWebEnv({ VITE_API_BASE_URL: bad });
      } catch (err) {
        caught = err as Error;
      }
      expect(caught).toBeInstanceOf(Error);
      expect(caught?.message).toContain("VITE_API_BASE_URL");
      if (typeof bad === "string" && bad.length > 0) {
        expect(caught?.message).not.toContain(bad);
      }
    }
  });

  it("accepts optional VITE_GOOGLE_CLIENT_ID and omits it when empty", () => {
    expect(parseWebEnv({ VITE_GOOGLE_CLIENT_ID: "client-123.apps.googleusercontent.com" })).toEqual(
      {
        apiBaseUrl: "/api/v1",
        autoLoadSession: true,
        googleClientId: "client-123.apps.googleusercontent.com",
      },
    );

    const empty = parseWebEnv({ VITE_GOOGLE_CLIENT_ID: "   " });
    expect(empty).toEqual({ apiBaseUrl: "/api/v1", autoLoadSession: true });
    expect("googleClientId" in empty).toBe(false);
  });

  it("rejects non-string VITE_GOOGLE_CLIENT_ID without echoing value", () => {
    expect(() => parseWebEnv({ VITE_GOOGLE_CLIENT_ID: 42 })).toThrow(/VITE_GOOGLE_CLIENT_ID/);
  });

  it("accepts allowlisted public VITE_GOOGLE_PICKER_API_KEY and omits it when empty", () => {
    expect(parseWebEnv({ VITE_GOOGLE_PICKER_API_KEY: "AIzaSyPublicPickerKey123" })).toEqual({
      apiBaseUrl: "/api/v1",
      autoLoadSession: true,
      googlePickerApiKey: "AIzaSyPublicPickerKey123",
    });

    const empty = parseWebEnv({ VITE_GOOGLE_PICKER_API_KEY: "   " });
    expect(empty).toEqual({ apiBaseUrl: "/api/v1", autoLoadSession: true });
    expect("googlePickerApiKey" in empty).toBe(false);
  });

  it("rejects non-string VITE_GOOGLE_PICKER_API_KEY without echoing value", () => {
    expect(() => parseWebEnv({ VITE_GOOGLE_PICKER_API_KEY: 99 })).toThrow(
      /VITE_GOOGLE_PICKER_API_KEY/,
    );
  });

  it("parses VITE_AUTO_LOAD_SESSION with default true and accepts true/false/1/0", () => {
    expect(parseWebEnv({}).autoLoadSession).toBe(true);
    expect(parseWebEnv({ VITE_AUTO_LOAD_SESSION: "" }).autoLoadSession).toBe(true);
    expect(parseWebEnv({ VITE_AUTO_LOAD_SESSION: "   " }).autoLoadSession).toBe(true);
    expect(parseWebEnv({ VITE_AUTO_LOAD_SESSION: "true" }).autoLoadSession).toBe(true);
    expect(parseWebEnv({ VITE_AUTO_LOAD_SESSION: "TRUE" }).autoLoadSession).toBe(true);
    expect(parseWebEnv({ VITE_AUTO_LOAD_SESSION: "1" }).autoLoadSession).toBe(true);
    expect(parseWebEnv({ VITE_AUTO_LOAD_SESSION: "false" }).autoLoadSession).toBe(false);
    expect(parseWebEnv({ VITE_AUTO_LOAD_SESSION: " False " }).autoLoadSession).toBe(false);
    expect(parseWebEnv({ VITE_AUTO_LOAD_SESSION: "0" }).autoLoadSession).toBe(false);
  });

  it("rejects invalid VITE_AUTO_LOAD_SESSION values without echoing them", () => {
    const badValues = ["yes", "no", "maybe", 0, false];
    for (const bad of badValues) {
      let caught: Error | undefined;
      try {
        parseWebEnv({ VITE_AUTO_LOAD_SESSION: bad });
      } catch (err) {
        caught = err as Error;
      }
      expect(caught).toBeInstanceOf(Error);
      expect(caught?.message).toContain("VITE_AUTO_LOAD_SESSION");
      if (typeof bad === "string" && bad.length > 0) {
        expect(caught?.message).not.toContain(bad);
      }
    }
  });

  it("rejects forbidden secret-like VITE_* keys and never echoes secret values", () => {
    const forbidden = [
      ["VITE_OPENROUTER_API_KEY", "sk-or-super-secret-value-1"],
      ["VITE_OTHER_API_KEY", "other-secret-api-key-value"],
      ["VITE_CUSTOM_API_KEY", "custom-secret-api-key-value"],
      [
        "VITE_MONGODB_URI",
        buildTestMongoUri("mongodb+srv", "admin", "s3cr3t", "cluster.mongodb.net/db"),
      ],
      ["VITE_SESSION_SECRET", "ultra-secret-session-token-value"],
      ["VITE_DRIVE_TOKEN_ENCRYPTION_KEY", "base64-encryption-secret-xyz"],
      ["VITE_GOOGLE_CLIENT_SECRET", "google-oauth-secret-abc"],
      ["VITE_PRIVATE_KEY", "private-key-material-999"],
      ["VITE_DB_PASSWORD", "hunter2-db-password"],
      ["VITE_R2_SECRET_ACCESS_KEY", "r2-secret-access-key-val"],
      ["VITE_BACKUP_ENCRYPTION_KEY", "backup-key-val-123"],
    ] as const;

    for (const [key, secretValue] of forbidden) {
      let caught: Error | undefined;
      try {
        parseWebEnv({ [key]: secretValue });
      } catch (err) {
        caught = err as Error;
      }
      expect(caught).toBeInstanceOf(Error);
      expect(caught?.message).toContain(key);
      expect(caught?.message).not.toContain(secretValue);
    }
  });

  it("ignores non-VITE_ keys", () => {
    expect(
      parseWebEnv({
        NODE_ENV: "development",
        OPENROUTER_API_KEY: "backend-only-secret",
        MONGODB_URI: "mongodb://localhost:27017/lector",
      }),
    ).toEqual({ apiBaseUrl: "/api/v1", autoLoadSession: true });
  });
});

describe("getWebEnv", () => {
  it("returns validated env from import.meta.env with default apiBaseUrl and autoLoadSession", () => {
    const env = getWebEnv();
    expect(env.apiBaseUrl).toBe("/api/v1");
    expect(env.autoLoadSession).toBe(true);
    expect(getWebEnv()).toBe(env);
  });
});

describe("scanTextForSecretKeys", () => {
  it("returns empty array for clean bundle text", () => {
    expect(scanTextForSecretKeys('const url="/api/v1";console.log("Lector");')).toEqual([]);
  });

  it("detects leaked server env key names and VITE_-prefixed variants", () => {
    const leaked =
      'const a="OPENROUTER_API_KEY";const b="VITE_MONGODB_URI";const c="SESSION_SECRET";const d="DRIVE_TOKEN_ENCRYPTION_KEY";const e="GEMINI_API_KEY";const f="MISTRAL_API_KEY";const g="CLOUDFLARE_AI_API_TOKEN";';
    expect(scanTextForSecretKeys(leaked)).toEqual([
      "CLOUDFLARE_AI_API_TOKEN",
      "DRIVE_TOKEN_ENCRYPTION_KEY",
      "GEMINI_API_KEY",
      "MISTRAL_API_KEY",
      "MONGODB_URI",
      "OPENROUTER_API_KEY",
      "SESSION_SECRET",
    ]);
  });

  it("detects duplicate occurrences only once", () => {
    expect(scanTextForSecretKeys("MONGODB_URI ... MONGODB_URI")).toEqual(["MONGODB_URI"]);
  });
});
