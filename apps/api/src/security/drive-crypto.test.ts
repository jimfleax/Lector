import { describe, expect, it } from "vitest";
import {
  DriveTokenCryptoError,
  createDriveDownloadTicketService,
  createDriveOAuthStateService,
  createDriveTokenCipher,
} from "./drive-crypto.js";

const KEY_V1 = Buffer.alloc(32, 11).toString("base64");
const KEY_V2 = Buffer.alloc(32, 22).toString("base64");
const STATE_SECRET = "oauth-state-hmac-secret-at-least-32-chars";
const TICKET_SECRET = "download-ticket-hmac-secret-at-least-32-chars";

describe("createDriveTokenCipher", () => {
  it("encrypts and decrypts refresh tokens with random 12B IV and 16B authTag", () => {
    const cipher = createDriveTokenCipher({
      primaryKeyBase64: KEY_V1,
      primaryKeyVersion: "v1",
    });
    const plaintext = "1//0gFakeRefreshTokenSecretValue";

    const env1 = cipher.encrypt(plaintext, "user-1");
    const env2 = cipher.encrypt(plaintext, "user-1");

    expect(env1.alg).toBe("aes-256-gcm");
    expect(env1.keyVersion).toBe("v1");
    expect(Buffer.from(env1.iv, "base64").byteLength).toBe(12);
    expect(Buffer.from(env1.authTag, "base64").byteLength).toBe(16);
    expect(env1.iv).not.toBe(env2.iv);
    expect(env1.ciphertext).not.toBe(env2.ciphertext);
    expect(JSON.stringify(env1)).not.toContain(plaintext);

    expect(cipher.decrypt(env1, "user-1")).toBe(plaintext);
    expect(cipher.decrypt(env2, "user-1")).toBe(plaintext);
  });

  it("supports zero-downtime dual-key rotation from previousKeys", () => {
    const oldCipher = createDriveTokenCipher({
      primaryKeyBase64: KEY_V1,
      primaryKeyVersion: "v1",
    });
    const rotatedCipher = createDriveTokenCipher({
      primaryKeyBase64: KEY_V2,
      primaryKeyVersion: "v2",
      previousKeys: { v1: KEY_V1 },
    });

    const oldEnvelope = oldCipher.encrypt("refresh-before-rotation", "user-rot");
    expect(oldEnvelope.keyVersion).toBe("v1");
    expect(rotatedCipher.decrypt(oldEnvelope, "user-rot")).toBe("refresh-before-rotation");

    const newEnvelope = rotatedCipher.encrypt("refresh-after-rotation", "user-rot");
    expect(newEnvelope.keyVersion).toBe("v2");
    expect(rotatedCipher.decrypt(newEnvelope, "user-rot")).toBe("refresh-after-rotation");
  });

  it("rejects wrong userId, tampered ciphertext/authTag, and unknown keyVersion without leaking secrets", () => {
    const cipher = createDriveTokenCipher({
      primaryKeyBase64: KEY_V1,
      primaryKeyVersion: "v1",
    });
    const secret = "1//super-sensitive-google-refresh-token";
    const env = cipher.encrypt(secret, "user-owner");

    // Wrong userId (AAD mismatch)
    expect(() => cipher.decrypt(env, "user-other")).toThrowError(DriveTokenCryptoError);
    try {
      cipher.decrypt(env, "user-other");
    } catch (err) {
      const msg = (err as Error).message;
      expect(msg).not.toContain(secret);
      expect(msg).not.toContain(KEY_V1);
    }

    // Tampered ciphertext
    const ct = Buffer.from(env.ciphertext, "base64");
    ct[0] = (ct[0] ?? 0) ^ 0xff;
    expect(() =>
      cipher.decrypt({ ...env, ciphertext: ct.toString("base64") }, "user-owner"),
    ).toThrowError(DriveTokenCryptoError);

    // Tampered authTag
    const tag = Buffer.from(env.authTag, "base64");
    tag[0] = (tag[0] ?? 0) ^ 0x01;
    expect(() =>
      cipher.decrypt({ ...env, authTag: tag.toString("base64") }, "user-owner"),
    ).toThrowError(DriveTokenCryptoError);

    // Tampered keyVersion (AAD mismatch / unknown version)
    expect(() => cipher.decrypt({ ...env, keyVersion: "v99" }, "user-owner")).toThrowError(
      DriveTokenCryptoError,
    );
  });

  it("rejects invalid key lengths without echoing key values", () => {
    const badKey = Buffer.alloc(16, 1).toString("base64");
    let caught: Error | undefined;
    try {
      createDriveTokenCipher({ primaryKeyBase64: badKey, primaryKeyVersion: "v1" });
    } catch (err) {
      caught = err as Error;
    }
    expect(caught).toBeInstanceOf(DriveTokenCryptoError);
    expect(caught?.message).not.toContain(badKey);
  });
});

describe("createDriveOAuthStateService", () => {
  it("signs and verifies OAuth state bound to userId, nonce, and exp", () => {
    const svc = createDriveOAuthStateService(STATE_SECRET);
    const now = 1_700_000_000_000;
    const state = svc.sign({ userId: "usr-1", nonce: "nonce-123", ttlSeconds: 600, nowMs: now });

    const verified = svc.verify(state, "usr-1", now + 10_000);
    expect(verified.userId).toBe("usr-1");
    expect(verified.nonce).toBe("nonce-123");
    expect(verified.exp).toBe(Math.floor(now / 1000) + 600);
  });

  it("rejects expired, tampered, or wrong-user OAuth state", () => {
    const svc = createDriveOAuthStateService(STATE_SECRET);
    const now = 1_700_000_000_000;
    const state = svc.sign({ userId: "usr-1", ttlSeconds: 60, nowMs: now });

    expect(() => svc.verify(state, "usr-2", now + 1000)).toThrowError(DriveTokenCryptoError);
    expect(() => svc.verify(state, "usr-1", now + 61_000)).toThrowError(DriveTokenCryptoError);
    expect(() => svc.verify(`${state}x`, "usr-1", now + 1000)).toThrowError(DriveTokenCryptoError);
    expect(() => svc.verify("not-a-valid-state", "usr-1", now)).toThrowError(DriveTokenCryptoError);
  });
});

describe("createDriveDownloadTicketService", () => {
  it("signs and verifies download tickets with default 5 min TTL and no tokens inside", () => {
    const svc = createDriveDownloadTicketService(TICKET_SECRET);
    const now = 1_700_000_000_000;
    const ticket = svc.sign({
      userId: "usr-1",
      bookId: "book-42",
      driveFileId: "drive-file-xyz",
      nowMs: now,
    });

    const verified = svc.verify(
      ticket,
      { userId: "usr-1", bookId: "book-42", driveFileId: "drive-file-xyz" },
      now + 60_000,
    );
    expect(verified.userId).toBe("usr-1");
    expect(verified.bookId).toBe("book-42");
    expect(verified.driveFileId).toBe("drive-file-xyz");
    expect(verified.exp).toBe(Math.floor(now / 1000) + 300);

    const payloadRaw = Buffer.from(ticket.split(".")[0] ?? "", "base64url").toString("utf8");
    expect(payloadRaw).not.toContain("accessToken");
    expect(payloadRaw).not.toContain("refreshToken");
  });

  it("rejects expired, tampered, or mismatched download tickets", () => {
    const svc = createDriveDownloadTicketService(TICKET_SECRET);
    const now = 1_700_000_000_000;
    const ticket = svc.sign({
      userId: "usr-1",
      bookId: "book-42",
      driveFileId: "drive-file-xyz",
      nowMs: now,
    });

    expect(() => svc.verify(ticket, { userId: "usr-other" }, now + 1000)).toThrowError(
      DriveTokenCryptoError,
    );
    expect(() => svc.verify(ticket, { bookId: "book-other" }, now + 1000)).toThrowError(
      DriveTokenCryptoError,
    );
    expect(() => svc.verify(ticket, { driveFileId: "other-file" }, now + 1000)).toThrowError(
      DriveTokenCryptoError,
    );
    expect(() => svc.verify(ticket, undefined, now + 301_000)).toThrowError(DriveTokenCryptoError);
    expect(() => svc.verify(`${ticket}a`, undefined, now + 1000)).toThrowError(
      DriveTokenCryptoError,
    );
  });
});
