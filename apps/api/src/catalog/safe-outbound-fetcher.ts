import { lookup as dnsLookupDefault } from "node:dns/promises";
import { isIP } from "node:net";
import { type BookFormat, CATALOG_LIMITS, isAllowedCatalogHost } from "@lector/domain";

export const DEFAULT_CATALOG_USER_AGENT = "LectorReader/0.1 (+https://github.com/jimfleax/Lector)";

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
const EPUB_MAGIC = [0x50, 0x4b, 0x03, 0x04] as const;
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const;
const ELF_MAGIC = [0x7f, 0x45, 0x4c, 0x46] as const;
const MZ_MAGIC = [0x4d, 0x5a] as const;

export type CatalogOutboundErrorCode =
  "CATALOG_HOST_BLOCKED" | "CATALOG_REDIRECT_LIMIT" | "CATALOG_INVALID_URL" | "CATALOG_TIMEOUT";

export class CatalogOutboundError extends Error {
  readonly code: CatalogOutboundErrorCode;
  readonly status: number;

  constructor(code: CatalogOutboundErrorCode, message: string, status = 403) {
    super(message);
    this.name = "CatalogOutboundError";
    this.code = code;
    this.status = status;
  }
}

export interface DnsLookupResult {
  readonly address: string;
  readonly family: number;
}

export type DnsLookupFn = (hostname: string) => Promise<readonly DnsLookupResult[]>;

export interface SafeOutboundFetchOptions {
  readonly dnsLookup?: DnsLookupFn | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly userAgent?: string | undefined;
  readonly maxRedirects?: number | undefined;
  readonly allowArxiv?: boolean | undefined;
  readonly defaultTimeoutMs?: number | undefined;
}

export interface SafeFetchRequestInit {
  readonly method?: "GET" | "HEAD" | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs?: number | undefined;
  readonly allowArxiv?: boolean | undefined;
}

export interface SafeOutboundFetcher {
  fetch(rawUrl: string, init?: SafeFetchRequestInit): Promise<Response>;
}

function stripBracketsAndZone(raw: string): string {
  let value = raw.trim();
  if (value.startsWith("[") && value.endsWith("]")) {
    value = value.slice(1, -1);
  }
  const zoneIndex = value.indexOf("%");
  if (zoneIndex !== -1) {
    value = value.slice(0, zoneIndex);
  }
  return value;
}

function parseIpv4Octets(ip: string): readonly [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    octets.push(n);
  }
  return [octets[0] ?? 0, octets[1] ?? 0, octets[2] ?? 0, octets[3] ?? 0];
}

function isBlockedIpv4Octets(octets: readonly [number, number, number, number]): boolean {
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a >= 224) return true; // multicast (224.0.0.0/4) and reserved (240.0.0.0/4)
  return false;
}

function parseIpv6Hextets(ip: string): number[] | null {
  const lower = ip.toLowerCase();
  // Normalize trailing dotted IPv4 segment (e.g. ::ffff:127.0.0.1) into two hextets
  const lastColon = lower.lastIndexOf(":");
  let working = lower;
  if (lastColon !== -1 && lower.slice(lastColon + 1).includes(".")) {
    const ipv4 = parseIpv4Octets(lower.slice(lastColon + 1));
    if (ipv4 === null) return null;
    const hi = ((ipv4[0] << 8) | ipv4[1]).toString(16);
    const lo = ((ipv4[2] << 8) | ipv4[3]).toString(16);
    working = `${lower.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = working.split("::");
  if (halves.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (side === "") return [];
    const tokens = side.split(":");
    const out: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
      out.push(Number.parseInt(token, 16));
    }
    return out;
  };

  const left = parseSide(halves[0] ?? "");
  if (left === null) return null;

  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }

  const right = parseSide(halves[1] ?? "");
  if (right === null) return null;

  const zerosNeeded = 8 - (left.length + right.length);
  if (zerosNeeded < 0) return null;
  return [...left, ...new Array<number>(zerosNeeded).fill(0), ...right];
}

/**
 * Returns `true` for any loopback, private, link-local, metadata, CGNAT,
 * multicast, unspecified, IPv4-mapped private IPv6, or unparseable IP address.
 */
export function isBlockedIpAddress(ip: string): boolean {
  const cleaned = stripBracketsAndZone(ip);
  const family = isIP(cleaned);

  if (family === 4) {
    const octets = parseIpv4Octets(cleaned);
    return octets === null ? true : isBlockedIpv4Octets(octets);
  }

  if (family === 6) {
    const groups = parseIpv6Hextets(cleaned);
    if (groups === null || groups.length !== 8) return true;

    const g0 = groups[0] ?? 0;
    const g1 = groups[1] ?? 0;
    const g2 = groups[2] ?? 0;
    const g3 = groups[3] ?? 0;
    const g4 = groups[4] ?? 0;
    const g5 = groups[5] ?? 0;
    const g6 = groups[6] ?? 0;
    const g7 = groups[7] ?? 0;

    // Unspecified (::) and loopback (::1)
    const firstSixZero = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
    if (firstSixZero && g6 === 0 && (g7 === 0 || g7 === 1)) return true;

    // IPv4-compatible (::a.b.c.d) — deprecated and bypass-prone
    if (firstSixZero) return true;

    // IPv4-mapped (::ffff:0:0/96)
    const isV4Mapped = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff;
    if (isV4Mapped) {
      const octets: readonly [number, number, number, number] = [
        (g6 >> 8) & 0xff,
        g6 & 0xff,
        (g7 >> 8) & 0xff,
        g7 & 0xff,
      ];
      return isBlockedIpv4Octets(octets);
    }

    // NAT64 well-known prefix (64:ff9b::/96)
    if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      return true;
    }

    // Unique local address (fc00::/7)
    if ((g0 & 0xfe00) === 0xfc00) return true;

    // Link-local (fe80::/10)
    if ((g0 & 0xffc0) === 0xfe80) return true;

    // Multicast (ff00::/8)
    if ((g0 & 0xff00) === 0xff00) return true;

    return false;
  }

  return true;
}

/**
 * Strictly validates an outbound catalog URL:
 * - HTTPS only
 * - Default/443 port only
 * - No embedded credentials (`user:pass@`)
 * - Exact hostname allowlist via `@lector/domain` `isAllowedCatalogHost`
 */
export function validateCatalogOutboundUrl(
  rawUrl: string,
  options?: { readonly allowArxiv?: boolean | undefined },
): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new CatalogOutboundError("CATALOG_INVALID_URL", `Invalid catalog URL: ${rawUrl}`, 400);
  }

  if (url.protocol !== "https:") {
    throw new CatalogOutboundError(
      "CATALOG_HOST_BLOCKED",
      `Catalog URL protocol "${url.protocol}" is not permitted; HTTPS is required`,
      403,
    );
  }

  if (url.username !== "" || url.password !== "") {
    throw new CatalogOutboundError(
      "CATALOG_HOST_BLOCKED",
      "Catalog URL must not contain embedded credentials",
      403,
    );
  }

  if (url.port !== "" && url.port !== "443") {
    throw new CatalogOutboundError(
      "CATALOG_HOST_BLOCKED",
      `Catalog URL port "${url.port}" is not permitted; only 443 is allowed`,
      403,
    );
  }

  const bareHost = stripBracketsAndZone(url.hostname);
  if (isIP(bareHost) !== 0) {
    throw new CatalogOutboundError(
      "CATALOG_HOST_BLOCKED",
      "Literal IP hostnames are not permitted for outbound catalog requests",
      403,
    );
  }

  if (!isAllowedCatalogHost(bareHost, options)) {
    throw new CatalogOutboundError(
      "CATALOG_HOST_BLOCKED",
      `Catalog host "${bareHost}" is not in the outbound allowlist`,
      403,
    );
  }

  return url;
}

function hasPrefix(bytes: Uint8Array, prefix: readonly number[]): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[i] !== prefix[i]) return false;
  }
  return true;
}

/**
 * Verifies the leading bytes of a fetched catalog asset match its declared format.
 * Rejects mismatched headers and binary null-byte/executable payloads masquerading as text.
 */
export function verifyMagicBytesPrefix(format: BookFormat | string, bytes: Uint8Array): boolean {
  const normalized = format.trim().toLowerCase();
  if (normalized === "epub") {
    return hasPrefix(bytes, EPUB_MAGIC);
  }
  if (normalized === "pdf") {
    return hasPrefix(bytes, PDF_MAGIC);
  }
  if (normalized === "txt" || normalized === "html") {
    if (hasPrefix(bytes, ELF_MAGIC) || hasPrefix(bytes, MZ_MAGIC)) return false;
    if (hasPrefix(bytes, EPUB_MAGIC) || hasPrefix(bytes, PDF_MAGIC)) return false;
    for (let i = 0; i < bytes.length; i += 1) {
      if (bytes[i] === 0x00) return false;
    }
    return true;
  }
  return false;
}

function combineSignals(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(
      new CatalogOutboundError(
        "CATALOG_TIMEOUT",
        `Catalog request timed out after ${timeoutMs}ms`,
        504,
      ),
    );
  }, timeoutMs);

  const onAbort = () => {
    controller.abort(callerSignal?.reason);
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      clearTimeout(timer);
      controller.abort(callerSignal.reason);
      return { signal: controller.signal, cleanup: () => {} };
    }
    callerSignal.addEventListener("abort", onAbort, { once: true });
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", onAbort);
    },
  };
}

/**
 * Creates an SSRF-hardened outbound HTTP fetcher for Open Catalog adapters and downloads.
 * Re-validates scheme, host allowlist, DNS resolution, and blocked IP ranges on every redirect hop.
 */
export function createSafeOutboundFetcher(options?: SafeOutboundFetchOptions): SafeOutboundFetcher {
  const dnsLookup: DnsLookupFn =
    options?.dnsLookup ?? ((host) => dnsLookupDefault(host, { all: true }));
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  const userAgent = options?.userAgent ?? DEFAULT_CATALOG_USER_AGENT;
  const maxRedirects = options?.maxRedirects ?? CATALOG_LIMITS.maxRedirects;
  const defaultTimeoutMs = options?.defaultTimeoutMs ?? CATALOG_LIMITS.adapterTimeoutMs;
  const defaultAllowArxiv = options?.allowArxiv ?? false;

  return {
    async fetch(rawUrl: string, init?: SafeFetchRequestInit): Promise<Response> {
      const allowArxiv = init?.allowArxiv ?? defaultAllowArxiv;
      const timeoutMs = init?.timeoutMs ?? defaultTimeoutMs;
      const method = init?.method ?? "GET";

      let currentUrl = rawUrl;
      let redirects = 0;

      while (true) {
        const validatedUrl = validateCatalogOutboundUrl(currentUrl, { allowArxiv });

        let addresses: readonly DnsLookupResult[];
        try {
          addresses = await dnsLookup(validatedUrl.hostname);
        } catch (err) {
          throw new CatalogOutboundError(
            "CATALOG_HOST_BLOCKED",
            `DNS lookup failed for "${validatedUrl.hostname}": ${err instanceof Error ? err.message : String(err)}`,
            403,
          );
        }

        if (addresses.length === 0) {
          throw new CatalogOutboundError(
            "CATALOG_HOST_BLOCKED",
            `DNS lookup returned no addresses for "${validatedUrl.hostname}"`,
            403,
          );
        }

        for (const entry of addresses) {
          if (isBlockedIpAddress(entry.address)) {
            throw new CatalogOutboundError(
              "CATALOG_HOST_BLOCKED",
              `Resolved IP "${entry.address}" for "${validatedUrl.hostname}" is blocked`,
              403,
            );
          }
        }

        const headers = new Headers(init?.headers);
        if (!headers.has("user-agent")) {
          headers.set("user-agent", userAgent);
        }

        const { signal, cleanup } = combineSignals(init?.signal, timeoutMs);
        let response: Response;
        try {
          response = await fetchImpl(validatedUrl.toString(), {
            method,
            headers,
            redirect: "manual",
            signal,
          });
        } finally {
          cleanup();
        }

        if (!REDIRECT_STATUSES.has(response.status)) {
          return response;
        }

        const location = response.headers.get("location");
        if (!location) {
          return response;
        }

        if (redirects >= maxRedirects) {
          await response.body?.cancel().catch(() => {});
          throw new CatalogOutboundError(
            "CATALOG_REDIRECT_LIMIT",
            `Exceeded maximum redirect limit (${maxRedirects})`,
            403,
          );
        }

        await response.body?.cancel().catch(() => {});
        currentUrl = new URL(location, validatedUrl).toString();
        redirects += 1;
      }
    },
  };
}
