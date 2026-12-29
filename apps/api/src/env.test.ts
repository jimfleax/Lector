import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { formatEnvErrors, parseApiEnv } from "./env.js";

const VALID_32_BYTE_BASE64 = Buffer.alloc(32, 7).toString("base64");
const VALID_SESSION_SECRET = "s".repeat(32);

function buildTestMongoUri(
  protocol: "mongodb" | "mongodb+srv",
  username: string,
  password: string,
  hostAndPath: string,
): string {
  return [`${protocol}:`, "//", username, ":", password, "@", hostAndPath].join("");
}

describe("parseApiEnv", () => {
  it("applies safe defaults in development and test", () => {
    const dev = parseApiEnv({ NODE_ENV: "development" });
    expect(dev.NODE_ENV).toBe("development");
    expect(dev.PORT).toBe(3001);
    expect(dev.API_BASE_URL).toBe("http://localhost:3001");
    expect(dev.WEB_ORIGIN).toBe("http://localhost:5173");
    expect(dev.DRIVE_TOKEN_KEY_VERSION).toBe("v1");
    expect(dev.DRIVE_TOKEN_ENCRYPTION_KEY_PREV).toBeUndefined();

    const test = parseApiEnv({ NODE_ENV: "test" });
    expect(test.NODE_ENV).toBe("test");
    expect(test.PORT).toBe(3001);
  });

  it("requires API_BASE_URL and WEB_ORIGIN in production", () => {
    expect(() => parseApiEnv({ NODE_ENV: "production" })).toThrowError(
      /API_BASE_URL.*WEB_ORIGIN|WEB_ORIGIN.*API_BASE_URL/,
    );
  });

  it("allows phase-gated optional fields to be omitted or empty in production", () => {
    const env = parseApiEnv({
      NODE_ENV: "production",
      API_BASE_URL: "https://api.lector.example",
      WEB_ORIGIN: "https://lector.example",
      MONGODB_URI: "",
      SESSION_SECRET: "",
      DRIVE_TOKEN_ENCRYPTION_KEY: "",
      R2_ACCOUNT_ID: "",
    });
    expect(env.API_BASE_URL).toBe("https://api.lector.example");
    expect(env.WEB_ORIGIN).toBe("https://lector.example");
    expect(env.MONGODB_URI).toBeUndefined();
    expect(env.SESSION_SECRET).toBeUndefined();
    expect(env.DRIVE_TOKEN_ENCRYPTION_KEY).toBeUndefined();
    expect(env.GEMINI_API_KEY).toBeUndefined();
    expect(env.MISTRAL_API_KEY).toBeUndefined();
    expect(env.CLOUDFLARE_ACCOUNT_ID).toBeUndefined();
    expect(env.CLOUDFLARE_AI_API_TOKEN).toBeUndefined();
  });

  it("validates non-empty phase-gated fields", () => {
    const env = parseApiEnv({
      NODE_ENV: "production",
      VERCEL_ENV: "production",
      PORT: "8080",
      API_BASE_URL: "https://api.lector.example",
      WEB_ORIGIN: "https://lector.example",
      MONGODB_URI: buildTestMongoUri(
        "mongodb+srv",
        "user",
        "pass",
        "cluster.mongodb.net/lector_prod?retryWrites=true",
      ),
      SESSION_SECRET: VALID_SESSION_SECRET,
      GOOGLE_CLIENT_ID: "id.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: "google-secret",
      GOOGLE_DESKTOP_CLIENT_ID: "desktop-id.apps.googleusercontent.com",
      GOOGLE_DESKTOP_CLIENT_SECRET: "desktop-secret",
      GOOGLE_DRIVE_REDIRECT_URI:
        "https://api.lector.example/api/v1/integrations/google-drive/callback",
      DRIVE_TOKEN_ENCRYPTION_KEY: VALID_32_BYTE_BASE64,
      GEMINI_API_KEY: "gemini-key",
      MISTRAL_API_KEY: "mistral-key",
      CLOUDFLARE_ACCOUNT_ID: "cf-account-id",
      CLOUDFLARE_AI_API_TOKEN: "cf-ai-token",
      R2_ACCOUNT_ID: "acct",
      R2_ACCESS_KEY_ID: "access",
      R2_SECRET_ACCESS_KEY: "r2-secret",
      R2_BUCKET_NAME: "lector-backups-prod",
      BACKUP_ENCRYPTION_KEY: "backup-key",
    });
    expect(env.PORT).toBe(8080);
    expect(env.VERCEL_ENV).toBe("production");
    expect(env.MONGODB_URI).toContain("lector_prod");
    expect(env.DRIVE_TOKEN_ENCRYPTION_KEY).toBe(VALID_32_BYTE_BASE64);
    expect(env.DRIVE_TOKEN_KEY_VERSION).toBe("v1");
    expect(env.GOOGLE_DESKTOP_CLIENT_ID).toBe("desktop-id.apps.googleusercontent.com");
    expect(env.GOOGLE_DESKTOP_CLIENT_SECRET).toBe("desktop-secret");
    expect(env.GEMINI_API_KEY).toBe("gemini-key");
    expect(env.MISTRAL_API_KEY).toBe("mistral-key");
    expect(env.CLOUDFLARE_ACCOUNT_ID).toBe("cf-account-id");
    expect(env.CLOUDFLARE_AI_API_TOKEN).toBe("cf-ai-token");
  });

  it("validates DRIVE_TOKEN_KEY_VERSION and DRIVE_TOKEN_ENCRYPTION_KEY_PREV without echoing secrets", () => {
    const prevKey = Buffer.alloc(32, 9).toString("base64");
    const env = parseApiEnv({
      NODE_ENV: "development",
      DRIVE_TOKEN_ENCRYPTION_KEY: VALID_32_BYTE_BASE64,
      DRIVE_TOKEN_KEY_VERSION: "v2",
      DRIVE_TOKEN_ENCRYPTION_KEY_PREV: prevKey,
    });
    expect(env.DRIVE_TOKEN_KEY_VERSION).toBe("v2");
    expect(env.DRIVE_TOKEN_ENCRYPTION_KEY_PREV).toBe(prevKey);

    const badPrevKey = "bad-prev-encryption-key-secret!!";
    let caught: Error | undefined;
    try {
      parseApiEnv({
        NODE_ENV: "development",
        DRIVE_TOKEN_ENCRYPTION_KEY_PREV: badPrevKey,
      });
    } catch (err) {
      caught = err as Error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught?.message).toContain("DRIVE_TOKEN_ENCRYPTION_KEY_PREV");
    expect(caught?.message).not.toContain(badPrevKey);
  });

  it("rejects invalid MONGODB_URI, SESSION_SECRET, and DRIVE_TOKEN_ENCRYPTION_KEY without echoing secrets", () => {
    const badMongo = "postgres://super-secret-user:super-secret-pass@db.example/mydb";
    const badSession = "short-secret-value-123";
    const badKey = "not-a-valid-32-byte-secret-key!!";

    let caught: Error | undefined;
    try {
      parseApiEnv({
        NODE_ENV: "development",
        MONGODB_URI: badMongo,
        SESSION_SECRET: badSession,
        DRIVE_TOKEN_ENCRYPTION_KEY: badKey,
      });
    } catch (err) {
      caught = err as Error;
    }

    expect(caught).toBeInstanceOf(Error);
    const msg = caught?.message ?? "";
    expect(msg).toContain("MONGODB_URI");
    expect(msg).toContain("SESSION_SECRET");
    expect(msg).toContain("DRIVE_TOKEN_ENCRYPTION_KEY");
    expect(msg).not.toContain(badMongo);
    expect(msg).not.toContain("super-secret-pass");
    expect(msg).not.toContain(badSession);
    expect(msg).not.toContain(badKey);
  });

  it("rejects VERCEL_ENV=preview when MONGODB_URI db path contains prod", () => {
    const secretMongo = buildTestMongoUri(
      "mongodb+srv",
      "u",
      "very-secret-pw",
      "cluster.mongodb.net/lector_prod?w=majority",
    );
    let caught: Error | undefined;
    try {
      parseApiEnv({
        NODE_ENV: "production",
        VERCEL_ENV: "preview",
        API_BASE_URL: "https://preview.lector.example",
        WEB_ORIGIN: "https://preview.lector.example",
        MONGODB_URI: secretMongo,
      });
    } catch (err) {
      caught = err as Error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect(caught?.message).toContain("MONGODB_URI");
    expect(caught?.message).not.toContain("very-secret-pw");
    expect(caught?.message).not.toContain(secretMongo);
  });

  it("allows VERCEL_ENV=preview when MONGODB_URI targets a non-prod database", () => {
    const env = parseApiEnv({
      NODE_ENV: "production",
      VERCEL_ENV: "preview",
      API_BASE_URL: "https://preview.lector.example",
      WEB_ORIGIN: "https://preview.lector.example",
      MONGODB_URI: buildTestMongoUri(
        "mongodb+srv",
        "u",
        "p",
        "cluster.mongodb.net/lector_preview?w=majority",
      ),
    });
    expect(env.VERCEL_ENV).toBe("preview");
    expect(env.MONGODB_URI).toContain("lector_preview");
  });

  it("rejects invalid PORT values", () => {
    expect(() => parseApiEnv({ NODE_ENV: "development", PORT: "0" })).toThrowError(/PORT/);
    expect(() => parseApiEnv({ NODE_ENV: "development", PORT: "70000" })).toThrowError(/PORT/);
    expect(() => parseApiEnv({ NODE_ENV: "development", PORT: "abc" })).toThrowError(/PORT/);
  });
});

describe("formatEnvErrors", () => {
  it("returns only key and code without secret values or messages", () => {
    const error = new ZodError([
      {
        code: "custom",
        path: ["SESSION_SECRET"],
        message: "leaked-secret-value",
      },
    ]);
    const formatted = formatEnvErrors(error);
    expect(formatted).toEqual([{ key: "SESSION_SECRET", code: "custom" }]);
    expect(JSON.stringify(formatted)).not.toContain("leaked-secret-value");
  });
});
