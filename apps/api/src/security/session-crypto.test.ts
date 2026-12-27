import { describe, expect, it } from "vitest";
import { generateOpaqueToken, hashSessionToken, verifyTokenHash } from "./session-crypto.js";

const SECRET_A = "a".repeat(32);
const SECRET_B = "b".repeat(32);

describe("session-crypto", () => {
  describe("generateOpaqueToken", () => {
    it("generates a 32-byte base64url token by default", () => {
      const token = generateOpaqueToken();
      expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(Buffer.from(token, "base64url").byteLength).toBe(32);
    });

    it("generates unique tokens across calls", () => {
      const first = generateOpaqueToken();
      const second = generateOpaqueToken();
      expect(first).not.toBe(second);
    });

    it("rejects byteLength < 16", () => {
      expect(() => generateOpaqueToken(8)).toThrow();
    });
  });

  describe("hashSessionToken", () => {
    it("produces deterministic HMAC-SHA256 hex digest", () => {
      const token = generateOpaqueToken();
      const h1 = hashSessionToken(token, SECRET_A);
      const h2 = hashSessionToken(token, SECRET_A);

      expect(h1).toBe(h2);
      expect(h1).toMatch(/^[0-9a-f]{64}$/);
      expect(h1).not.toBe(token);
    });

    it("produces different hashes for different secrets", () => {
      const token = generateOpaqueToken();
      expect(hashSessionToken(token, SECRET_A)).not.toBe(hashSessionToken(token, SECRET_B));
    });

    it("produces different hashes for different tokens", () => {
      const t1 = generateOpaqueToken();
      const t2 = generateOpaqueToken();
      expect(hashSessionToken(t1, SECRET_A)).not.toBe(hashSessionToken(t2, SECRET_A));
    });

    it("rejects empty token or empty secret", () => {
      expect(() => hashSessionToken("", SECRET_A)).toThrow();
      expect(() => hashSessionToken("token", "")).toThrow();
    });
  });

  describe("verifyTokenHash", () => {
    it("returns true for matching token/hash/secret", () => {
      const token = generateOpaqueToken();
      const expected = hashSessionToken(token, SECRET_A);
      expect(verifyTokenHash(token, expected, SECRET_A)).toBe(true);
    });

    it("returns false for wrong token, wrong secret, or altered hash", () => {
      const token = generateOpaqueToken();
      const expected = hashSessionToken(token, SECRET_A);
      const altered = `${expected.slice(0, -1)}${expected.endsWith("0") ? "1" : "0"}`;

      expect(verifyTokenHash(generateOpaqueToken(), expected, SECRET_A)).toBe(false);
      expect(verifyTokenHash(token, expected, SECRET_B)).toBe(false);
      expect(verifyTokenHash(token, altered, SECRET_A)).toBe(false);
    });

    it("returns false for malformed or empty inputs without throwing", () => {
      expect(verifyTokenHash("tok", "not-hex", SECRET_A)).toBe(false);
      expect(verifyTokenHash("tok", "abcd", SECRET_A)).toBe(false);
      expect(verifyTokenHash("", "a".repeat(64), SECRET_A)).toBe(false);
      expect(verifyTokenHash("tok", "a".repeat(64), "")).toBe(false);
    });
  });
});
