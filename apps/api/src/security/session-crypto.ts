import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const DEFAULT_TOKEN_BYTES = 32;
const MIN_TOKEN_BYTES = 16;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;

export function generateOpaqueToken(byteLength: number = DEFAULT_TOKEN_BYTES): string {
  if (!Number.isInteger(byteLength) || byteLength < MIN_TOKEN_BYTES) {
    throw new Error(`Token byteLength must be an integer >= ${MIN_TOKEN_BYTES}`);
  }
  return randomBytes(byteLength).toString("base64url");
}

export function hashSessionToken(rawToken: string, sessionSecret: string): string {
  if (rawToken.length === 0) {
    throw new Error("Session token must be non-empty");
  }
  if (sessionSecret.length === 0) {
    throw new Error("Session secret must be non-empty");
  }
  return createHmac("sha256", sessionSecret).update(rawToken, "utf8").digest("hex");
}

export function verifyTokenHash(
  rawToken: string,
  expectedHash: string,
  sessionSecret: string,
): boolean {
  if (rawToken.length === 0 || sessionSecret.length === 0 || !SHA256_HEX_REGEX.test(expectedHash)) {
    return false;
  }

  const actualHash = hashSessionToken(rawToken, sessionSecret);
  const actualBuf = Buffer.from(actualHash, "hex");
  const expectedBuf = Buffer.from(expectedHash, "hex");
  if (actualBuf.byteLength !== expectedBuf.byteLength) {
    return false;
  }

  return timingSafeEqual(actualBuf, expectedBuf);
}
