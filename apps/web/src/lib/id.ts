/**
 * Client-side idempotency/operation UUID generator with CSPRNG fallback.
 */

function formatUuidV4(bytes: Uint8Array): string {
  // Set RFC 4122 version (4) and variant (10xx) bits.
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function generateOperationId(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return cryptoObj.randomUUID();
  }
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    cryptoObj.getRandomValues(bytes);
    return formatUuidV4(bytes);
  }
  const fallbackBytes = new Uint8Array(16);
  for (let i = 0; i < fallbackBytes.length; i += 1) {
    fallbackBytes[i] = Math.floor(Math.random() * 256);
  }
  return formatUuidV4(fallbackBytes);
}
