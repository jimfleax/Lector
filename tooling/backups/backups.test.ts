import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type AlertEvent,
  createAlertTransportFromEnv,
  createDryRunAlertTransport,
  createResendAlertTransport,
  createWebhookAlertTransport,
} from "./alert-transport.js";
import { writeEncryptedBackup } from "./backup.js";
import {
  BACKUP_AUTH_TAG_BYTES,
  BACKUP_IV_BYTES,
  BACKUP_MAGIC,
  decryptBackupBuffer,
  encryptBackupBuffer,
  parseBackupKey,
} from "./crypto.js";
import {
  createBackupManifest,
  validateBackupManifest,
  verifyManifestIntegrity,
} from "./manifest.js";
import { restoreEncryptedBackup } from "./restore.js";
import { verifyEncryptedBackup } from "./verify.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "lector-backup-test-"));
  tempDirs.push(dir);
  return dir;
}

function makeKeyBuffer(): Buffer {
  return randomBytes(32);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("crypto", () => {
  it("parses valid 32-byte base64 and 64-char hex keys", () => {
    const raw = makeKeyBuffer();
    expect(parseBackupKey(raw.toString("base64")).equals(raw)).toBe(true);
    expect(parseBackupKey(raw.toString("hex")).equals(raw)).toBe(true);
    expect(parseBackupKey(`  ${raw.toString("hex").toUpperCase()}  `).equals(raw)).toBe(true);
  });

  it("rejects weak, short, blank, or malformed keys without echoing the input", () => {
    const badValues = [
      "",
      "   ",
      "short-secret-value",
      "a".repeat(63),
      "z".repeat(64),
      randomBytes(16).toString("base64"),
      randomBytes(48).toString("base64"),
    ];

    for (const bad of badValues) {
      let caught: Error | undefined;
      try {
        parseBackupKey(bad);
      } catch (err) {
        caught = err as Error;
      }
      expect(caught).toBeInstanceOf(Error);
      if (bad.trim().length > 0) {
        expect(caught?.message).not.toContain(bad.trim());
      }
    }
  });

  it("round-trips AES-256-GCM encrypt and decrypt including empty buffers", () => {
    const key = makeKeyBuffer();
    const samples = [
      Buffer.alloc(0),
      Buffer.from('{"books":[{"id":"b1"}]}', "utf8"),
      randomBytes(4096),
    ];

    for (const plaintext of samples) {
      const envelope = encryptBackupBuffer(plaintext, key);
      expect(envelope.subarray(0, BACKUP_MAGIC.length).toString("ascii")).toBe(BACKUP_MAGIC);
      const decrypted = decryptBackupBuffer(envelope, key);
      expect(decrypted.equals(plaintext)).toBe(true);
    }
  });

  it("rejects wrong key without leaking key material", () => {
    const keyA = makeKeyBuffer();
    const keyB = makeKeyBuffer();
    const envelope = encryptBackupBuffer(Buffer.from("sensitive-data"), keyA);

    let caught: Error | undefined;
    try {
      decryptBackupBuffer(envelope, keyB);
    } catch (err) {
      caught = err as Error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught?.message).not.toContain(keyB.toString("hex"));
    expect(caught?.message).not.toContain(keyB.toString("base64"));
    expect(caught?.message).not.toContain(keyA.toString("hex"));
  });

  it("rejects single-bit tampering in magic, version, IV, auth tag, and ciphertext", () => {
    const key = makeKeyBuffer();
    const envelope = encryptBackupBuffer(Buffer.from("tamper-check-payload"), key);
    const headerLen = BACKUP_MAGIC.length + 1;
    const ivStart = headerLen;
    const tagStart = ivStart + BACKUP_IV_BYTES;
    const ctStart = tagStart + BACKUP_AUTH_TAG_BYTES;

    const positions = [0, BACKUP_MAGIC.length, ivStart, tagStart, ctStart];
    for (const pos of positions) {
      const mutated = Buffer.from(envelope);
      mutated[pos] = (mutated[pos] ?? 0) ^ 0x01;
      expect(() => decryptBackupBuffer(mutated, key)).toThrow();
    }
  });

  it("rejects truncated envelopes", () => {
    const key = makeKeyBuffer();
    const envelope = encryptBackupBuffer(Buffer.from("abc"), key);
    expect(() => decryptBackupBuffer(Buffer.alloc(0), key)).toThrow();
    expect(() => decryptBackupBuffer(envelope.subarray(0, 10), key)).toThrow();
    expect(() =>
      decryptBackupBuffer(
        envelope.subarray(0, BACKUP_MAGIC.length + 1 + BACKUP_IV_BYTES + BACKUP_AUTH_TAG_BYTES - 1),
        key,
      ),
    ).toThrow();
  });
});

describe("manifest", () => {
  it("creates, validates, and verifies integrity of a backup manifest", () => {
    const plaintext = Buffer.from('{"ok":true}');
    const ciphertext = Buffer.from("ciphertext-bytes");
    const manifest = createBackupManifest({
      source: "synthetic",
      format: "json-snapshot",
      plaintext,
      ciphertext,
      collectionCounts: { users: 2, books: 5 },
    });

    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.cipher).toBe("aes-256-gcm");
    expect(manifest.rpoTargetHours).toBe(24);
    expect(manifest.rtoTargetHours).toBe(24);
    expect(validateBackupManifest(manifest)).toEqual(manifest);
    expect(() => verifyManifestIntegrity(manifest, ciphertext, plaintext)).not.toThrow();
  });

  it("detects SHA-256 and byte-length mismatches", () => {
    const plaintext = Buffer.from("hello-world");
    const ciphertext = Buffer.from("enc-hello-world");
    const manifest = createBackupManifest({
      source: "unit-test",
      format: "mongodump-archive-gzip",
      plaintext,
      ciphertext,
    });

    expect(() =>
      verifyManifestIntegrity(manifest, Buffer.from("enc-hello-worlD"), plaintext),
    ).toThrow(/ciphertext/i);
    expect(() => verifyManifestIntegrity(manifest, ciphertext, Buffer.from("hello-worlD"))).toThrow(
      /plaintext/i,
    );
    expect(() => validateBackupManifest({ ...manifest, schemaVersion: 2 })).toThrow();
  });
});

describe("backup / verify / restore lifecycle", () => {
  it("writes atomically with 0600 permissions, verifies, and restores", async () => {
    const dir = makeTempDir();
    const key = makeKeyBuffer();
    const plaintext = Buffer.from(JSON.stringify({ users: [{ id: "u1" }] }), "utf8");

    const written = writeEncryptedBackup(dir, "drill-001", plaintext, key, {
      source: "synthetic",
      format: "json-snapshot",
      collectionCounts: { users: 1 },
    });

    const encMode = statSync(written.encPath).mode & 0o777;
    const manifestMode = statSync(written.manifestPath).mode & 0o777;
    expect(encMode).toBe(0o600);
    expect(manifestMode).toBe(0o600);

    const verified = verifyEncryptedBackup(written.encPath, written.manifestPath, key);
    expect(verified.ok).toBe(true);
    expect(verified.plaintextBytes).toBe(plaintext.byteLength);
    expect(verified.rtoVerifyMs).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(verified)).not.toContain(key.toString("hex"));
    expect(JSON.stringify(verified)).not.toContain(key.toString("base64"));

    const restoreFn = vi.fn(async (data: Buffer) => {
      expect(data.equals(plaintext)).toBe(true);
    });
    const restored = await restoreEncryptedBackup(
      written.encPath,
      written.manifestPath,
      key,
      restoreFn,
    );
    expect(restored.ok).toBe(true);
    expect(restoreFn).toHaveBeenCalledTimes(1);
  });

  it("refuses to invoke restoreFn when ciphertext is tampered", async () => {
    const dir = makeTempDir();
    const key = makeKeyBuffer();
    const plaintext = Buffer.from("do-not-restore-if-tampered");

    const written = writeEncryptedBackup(dir, "tamper-001", plaintext, key, {
      source: "synthetic",
      format: "json-snapshot",
    });

    const encBytes = readFileSync(written.encPath);
    const flipped = Buffer.from(encBytes);
    flipped[flipped.length - 1] = (flipped[flipped.length - 1] ?? 0) ^ 0xff;
    writeFileSync(written.encPath, flipped);

    const restoreFn = vi.fn(async () => {});
    await expect(
      restoreEncryptedBackup(written.encPath, written.manifestPath, key, restoreFn),
    ).rejects.toThrow();
    expect(restoreFn).not.toHaveBeenCalled();
  });

  it("fails verification when manifest plaintext SHA-256 is altered", () => {
    const dir = makeTempDir();
    const key = makeKeyBuffer();
    const plaintext = Buffer.from("valid-plaintext");

    const written = writeEncryptedBackup(dir, "manifest-001", plaintext, key, {
      source: "synthetic",
      format: "json-snapshot",
    });

    const manifest = JSON.parse(readFileSync(written.manifestPath, "utf8")) as Record<
      string,
      unknown
    >;
    manifest.plaintextSha256 = createHash("sha256").update("other").digest("hex");
    writeFileSync(written.manifestPath, JSON.stringify(manifest, null, 2));

    expect(() => verifyEncryptedBackup(written.encPath, written.manifestPath, key)).toThrow(
      /plaintext/i,
    );
  });
});

describe("alert-transport", () => {
  const sampleEvent: AlertEvent = {
    severity: "critical",
    component: "backup-verify",
    code: "CHECKSUM_MISMATCH",
    summary: "Nightly backup failed integrity check",
    occurredAt: "2026-12-28T04:00:00.000Z",
    runbookRef: "docs/runbooks/backup-restore.md",
  };

  it("sends structured dry-run alerts with zero network calls", async () => {
    const captured: string[] = [];
    const transport = createDryRunAlertTransport((line) => captured.push(line));
    const result = await transport.send(sampleEvent);

    expect(result).toEqual({ ok: true, transport: "dry-run" });
    expect(captured).toHaveLength(1);
    expect(JSON.parse(captured[0] ?? "{}")).toMatchObject({
      transport: "dry-run",
      event: sampleEvent,
    });
  });

  it("sends Resend alerts via HTTPS POST with Bearer auth and redirect: error", async () => {
    const apiKey = "re_test_secret_1234567890";
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ id: "em_1" }), { status: 200 }),
    );
    const transport = createResendAlertTransport({
      apiKey,
      from: "alerts@lector.app",
      to: "ops@lector.app",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const result = await transport.send(sampleEvent);
    expect(result).toEqual({ ok: true, transport: "resend", status: 200 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("error");
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${apiKey}`);
  });

  it("never leaks Resend API key on HTTP failure", async () => {
    const apiKey = "re_super_secret_do_not_leak";
    const fetchMock = vi.fn(async () => new Response("unauthorized", { status: 401 }));
    const transport = createResendAlertTransport({
      apiKey,
      from: "alerts@lector.app",
      to: "ops@lector.app",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    let caught: Error | undefined;
    try {
      await transport.send(sampleEvent);
    } catch (err) {
      caught = err as Error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught?.message).not.toContain(apiKey);
  });

  it("rejects non-HTTPS webhook URLs and never leaks bearer token on error", async () => {
    const token = "wh_secret_token_do_not_leak";
    expect(() =>
      createWebhookAlertTransport({ url: "http://example.com/hook", bearerToken: token }),
    ).toThrow(/https/i);

    const fetchMock = vi.fn(async () => new Response("boom", { status: 500 }));
    const transport = createWebhookAlertTransport({
      url: "https://alerts.example.com/hook",
      bearerToken: token,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    let caught: Error | undefined;
    try {
      await transport.send(sampleEvent);
    } catch (err) {
      caught = err as Error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught?.message).not.toContain(token);
  });

  it("selects resend -> webhook -> dry-run from env", async () => {
    const dry = createAlertTransportFromEnv({});
    expect((await dry.send(sampleEvent)).transport).toBe("dry-run");

    const fetchMock = vi.fn(async () => new Response("{}", { status: 202 }));
    const webhook = createAlertTransportFromEnv(
      { ALERT_WEBHOOK_URL: "https://alerts.example.com/hook" },
      { fetchImpl: fetchMock as unknown as typeof fetch },
    );
    expect((await webhook.send(sampleEvent)).transport).toBe("webhook");

    const resend = createAlertTransportFromEnv(
      {
        RESEND_API_KEY: "re_env_key",
        ALERT_EMAIL_FROM: "alerts@lector.app",
        ALERT_EMAIL_TO: "ops@lector.app",
        ALERT_WEBHOOK_URL: "https://alerts.example.com/hook",
      },
      { fetchImpl: fetchMock as unknown as typeof fetch },
    );
    expect((await resend.send(sampleEvent)).transport).toBe("resend");
  });
});
