import { timingSafeEqual } from "node:crypto";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export type CsrfFailureReason =
  | "MISSING_ORIGIN"
  | "ORIGIN_MISMATCH"
  | "MISSING_CSRF_COOKIE"
  | "MISSING_CSRF_HEADER"
  | "CSRF_TOKEN_MISMATCH";

export class CsrfError extends Error {
  readonly code: CsrfFailureReason;

  constructor(code: CsrfFailureReason, message: string) {
    super(message);
    this.name = "CsrfError";
    this.code = code;
  }
}

export interface ValidateCsrfInput {
  readonly method: string;
  readonly allowedOrigin: string;
  readonly allowedOrigins?: readonly string[] | undefined;
  readonly origin?: string | null | undefined;
  readonly referer?: string | null | undefined;
  readonly secFetchSite?: string | null | undefined;
  readonly csrfCookie?: string | null | undefined;
  readonly csrfHeader?: string | null | undefined;
  readonly requireDoubleSubmit?: boolean;
}

export type CsrfValidationResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: CsrfFailureReason };

function extractOrigin(urlValue: string): string | null {
  try {
    return new URL(urlValue).origin;
  } catch {
    return null;
  }
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.byteLength !== bufB.byteLength) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

function failureMessage(reason: CsrfFailureReason): string {
  switch (reason) {
    case "MISSING_ORIGIN":
      return "CSRF check failed: missing request origin";
    case "ORIGIN_MISMATCH":
      return "CSRF check failed: request origin mismatch";
    case "MISSING_CSRF_COOKIE":
      return "CSRF check failed: missing CSRF cookie";
    case "MISSING_CSRF_HEADER":
      return "CSRF check failed: missing X-CSRF-Token header";
    case "CSRF_TOKEN_MISMATCH":
      return "CSRF check failed: token mismatch";
  }
}

export function validateCsrf(input: ValidateCsrfInput): CsrfValidationResult {
  if (SAFE_METHODS.has(input.method.toUpperCase())) {
    return { ok: true };
  }

  const expectedOrigins = new Set<string>();
  const rawAllowedOrigins = input.allowedOrigins ?? [input.allowedOrigin];
  for (const candidate of rawAllowedOrigins) {
    const normalized = extractOrigin(candidate);
    if (normalized !== null) {
      expectedOrigins.add(normalized);
    }
  }
  if (expectedOrigins.size === 0) {
    return { ok: false, reason: "ORIGIN_MISMATCH" };
  }

  const originHeader = input.origin?.trim();
  const refererHeader = input.referer?.trim();
  const secFetchSite = input.secFetchSite?.trim().toLowerCase();

  if (originHeader) {
    const requestOrigin = extractOrigin(originHeader);
    if (requestOrigin === null || !expectedOrigins.has(requestOrigin)) {
      return { ok: false, reason: "ORIGIN_MISMATCH" };
    }
  } else if (refererHeader) {
    const refererOrigin = extractOrigin(refererHeader);
    if (refererOrigin === null || !expectedOrigins.has(refererOrigin)) {
      return { ok: false, reason: "ORIGIN_MISMATCH" };
    }
  } else if (secFetchSite !== "same-origin") {
    return { ok: false, reason: "MISSING_ORIGIN" };
  }

  const requireDoubleSubmit = input.requireDoubleSubmit ?? true;
  if (!requireDoubleSubmit) {
    return { ok: true };
  }

  const cookieToken = input.csrfCookie?.trim() ?? "";
  if (cookieToken.length === 0) {
    return { ok: false, reason: "MISSING_CSRF_COOKIE" };
  }

  const headerToken = input.csrfHeader?.trim() ?? "";
  if (headerToken.length === 0) {
    return { ok: false, reason: "MISSING_CSRF_HEADER" };
  }

  if (!constantTimeEquals(cookieToken, headerToken)) {
    return { ok: false, reason: "CSRF_TOKEN_MISMATCH" };
  }

  return { ok: true };
}

export function validatePreAuthCsrf(
  input: Omit<ValidateCsrfInput, "requireDoubleSubmit">,
): CsrfValidationResult {
  return validateCsrf({
    ...input,
    requireDoubleSubmit: false,
  });
}

export function assertValidCsrf(input: ValidateCsrfInput): void {
  const result = validateCsrf(input);
  if (!result.ok) {
    throw new CsrfError(result.reason, failureMessage(result.reason));
  }
}

export function assertPreAuthCsrf(input: Omit<ValidateCsrfInput, "requireDoubleSubmit">): void {
  const result = validatePreAuthCsrf(input);
  if (!result.ok) {
    throw new CsrfError(result.reason, failureMessage(result.reason));
  }
}
