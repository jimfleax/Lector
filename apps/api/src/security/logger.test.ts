import { describe, expect, it } from "vitest";
import { createMetadataLogger } from "./logger.js";

describe("createMetadataLogger", () => {
  it("emits structured JSON with level, event, timestamp, and safe metadata", () => {
    const lines: string[] = [];
    const fixedDate = new Date("2026-12-27T09:00:00.000Z");
    const logger = createMetadataLogger({
      write: (line) => lines.push(line),
      now: () => fixedDate,
    });

    logger.info("auth_login_succeeded", {
      requestId: "req-123",
      method: "POST",
      path: "/api/v1/auth/google",
      status: 200,
      durationMs: 42,
    });

    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
    expect(parsed).toEqual({
      timestamp: "2026-12-27T09:00:00.000Z",
      level: "info",
      event: "auth_login_succeeded",
      requestId: "req-123",
      method: "POST",
      path: "/api/v1/auth/google",
      status: 200,
      durationMs: 42,
    });
  });

  it("recursively redacts sensitive keys without leaking values", () => {
    const lines: string[] = [];
    const logger = createMetadataLogger({
      write: (line) => lines.push(line),
      now: () => new Date("2026-12-27T09:00:00.000Z"),
    });

    logger.error("auth_failed", {
      requestId: "req-456",
      authorization: "Bearer super-secret",
      cookie: "__Host-lector_session=raw-cookie",
      "set-cookie": "__Host-lector_session=new-cookie",
      token: "raw-token",
      idToken: "google-id-token",
      sessionToken: "raw-session-token",
      tokenHash: "abc123hash",
      secret: "my-session-secret",
      password: "hunter2",
      email: "user@example.com",
      mongodb_uri: "mongodb+srv://user:pass@cluster.mongodb.net/lector",
      csrfToken: "csrf-raw",
      nested: {
        Authorization: "Bearer nested-secret",
        safeCount: 3,
        items: [{ id_token: "nested-id-token", label: "ok" }],
      },
    });

    const raw = lines[0] ?? "";
    expect(raw).not.toContain("super-secret");
    expect(raw).not.toContain("raw-cookie");
    expect(raw).not.toContain("new-cookie");
    expect(raw).not.toContain("raw-token");
    expect(raw).not.toContain("google-id-token");
    expect(raw).not.toContain("raw-session-token");
    expect(raw).not.toContain("abc123hash");
    expect(raw).not.toContain("my-session-secret");
    expect(raw).not.toContain("hunter2");
    expect(raw).not.toContain("user@example.com");
    expect(raw).not.toContain("mongodb+srv://");
    expect(raw).not.toContain("csrf-raw");
    expect(raw).not.toContain("nested-secret");
    expect(raw).not.toContain("nested-id-token");

    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(parsed.requestId).toBe("req-456");
    expect(parsed.authorization).toBe("[REDACTED]");
    expect(parsed.nested).toEqual({
      Authorization: "[REDACTED]",
      safeCount: 3,
      items: [{ id_token: "[REDACTED]", label: "ok" }],
    });
  });

  it("handles circular references safely", () => {
    const lines: string[] = [];
    const logger = createMetadataLogger({ write: (line) => lines.push(line) });

    const obj: Record<string, unknown> = { ok: true };
    obj.self = obj;

    logger.warn("circular_test", obj);
    const parsed = JSON.parse(lines[0] ?? "{}") as Record<string, unknown>;
    expect(parsed.ok).toBe(true);
    expect(parsed.self).toBe("[Circular]");
  });

  it("supports debug, info, warn, and error levels", () => {
    const levels: string[] = [];
    const logger = createMetadataLogger({
      write: (line) => {
        const parsed = JSON.parse(line) as { level: string };
        levels.push(parsed.level);
      },
    });

    logger.debug("d");
    logger.info("i");
    logger.warn("w");
    logger.error("e");

    expect(levels).toEqual(["debug", "info", "warn", "error"]);
  });

  it("C2A-10: redacts expanded sensitive auth, secret, ticket, and state keys", () => {
    const lines: string[] = [];
    const logger = createMetadataLogger({ write: (line) => lines.push(line) });

    logger.warn("sensitive_fields_test", {
      code: "oauth-auth-code",
      codeVerifier: "pkce-verifier-value",
      resumeToken: "resume-raw-value",
      "x-deletion-resume-token": "header-resume-value",
      deletionResumeToken: "body-resume-value",
      clientSecret: "google-client-secret",
      CRON_SECRET: "cron-bearer-secret",
      BACKUP_ENCRYPTION_KEY: "backup-enc-key",
      ticket: "signed-download-ticket",
      state: "signed-oauth-state",
      safeField: "keep-me",
    });

    const raw = lines[0] ?? "";
    for (const secret of [
      "oauth-auth-code",
      "pkce-verifier-value",
      "resume-raw-value",
      "header-resume-value",
      "body-resume-value",
      "google-client-secret",
      "cron-bearer-secret",
      "backup-enc-key",
      "signed-download-ticket",
      "signed-oauth-state",
    ]) {
      expect(raw).not.toContain(secret);
    }

    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(parsed.safeField).toBe("keep-me");
    expect(parsed.code).toBe("[REDACTED]");
    expect(parsed.codeVerifier).toBe("[REDACTED]");
    expect(parsed.resumeToken).toBe("[REDACTED]");
    expect(parsed["x-deletion-resume-token"]).toBe("[REDACTED]");
    expect(parsed.deletionResumeToken).toBe("[REDACTED]");
    expect(parsed.clientSecret).toBe("[REDACTED]");
    expect(parsed.CRON_SECRET).toBe("[REDACTED]");
    expect(parsed.BACKUP_ENCRYPTION_KEY).toBe("[REDACTED]");
    expect(parsed.ticket).toBe("[REDACTED]");
    expect(parsed.state).toBe("[REDACTED]");
  });
});
