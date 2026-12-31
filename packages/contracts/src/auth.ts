import { z } from "zod";
import { PublicIdSchema, createDataEnvelopeSchema } from "./envelope.js";
import { UserProfileSchema } from "./user.js";

export const ErrorCodeSchema = z.enum([
  "VALIDATION_ERROR",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "CSRF_REJECTED",
  "INVALID_ID_TOKEN",
  "ACCOUNT_UNAVAILABLE",
  "CONFIG_UNAVAILABLE",
  "CONFLICT",
  "NOT_FOUND",
  "PAYLOAD_TOO_LARGE",
  "RATE_LIMITED",
  "DRIVE_NOT_CONNECTED",
  "DRIVE_SCOPE_DENIED",
  "DRIVE_REVOCATION_PENDING",
  "FORBIDDEN_MANAGED_ONLY",
  "DRIVE_UPSTREAM_ERROR",
  "AI_UNAVAILABLE",
  "AI_QUOTA_EXCEEDED",
  "AI_CONSENT_REQUIRED",
  "AI_PROVIDER_REJECTED",
  "CATALOG_INVALID_FILTER",
  "CATALOG_RIGHTS_RESTRICTED",
  "CATALOG_HOST_BLOCKED",
  "CATALOG_ITEM_NOT_FOUND",
  "CATALOG_IMPORT_CONFLICT",
  "CATALOG_FILE_TOO_LARGE",
  "CATALOG_FORMAT_UNSUPPORTED",
  "CATALOG_RATE_LIMITED",
  "CATALOG_UPSTREAM_UNAVAILABLE",
  "CATALOG_UPSTREAM_TIMEOUT",
  "INTERNAL_ERROR",
]);

export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const DevicePlatformSchema = z.enum(["web", "desktop"]);

export type DevicePlatform = z.infer<typeof DevicePlatformSchema>;

export const GoogleAuthRequestSchema = z
  .object({
    idToken: z
      .string()
      .min(1)
      .max(4096)
      .refine((value) => value.trim().length > 0, {
        message: "idToken must not be blank",
      }),
    deviceLabel: z.string().trim().min(1).max(64).optional(),
    platform: DevicePlatformSchema.default("web"),
    nonce: z.string().min(1).max(256).optional(),
  })
  .strict();

export type GoogleAuthRequest = z.infer<typeof GoogleAuthRequestSchema>;

/**
 * Public session summary DTO. Never includes tokenHash, raw tokens, or internal _id.
 */
export const SessionSummarySchema = z
  .object({
    sessionId: PublicIdSchema,
    platform: DevicePlatformSchema,
    issuedAt: z.string().datetime(),
    expiresAt: z.string().datetime(),
    deviceLabel: z.string().min(1).max(64).optional(),
  })
  .strict();

export type SessionSummary = z.infer<typeof SessionSummarySchema>;

export const AuthenticatedSessionDataSchema = z
  .object({
    authenticated: z.literal(true),
    user: UserProfileSchema,
    session: SessionSummarySchema,
    csrfToken: z.string().min(1).max(256).optional(),
  })
  .strict();

export type AuthenticatedSessionData = z.infer<typeof AuthenticatedSessionDataSchema>;

export const UnauthenticatedSessionDataSchema = z
  .object({
    authenticated: z.literal(false),
    user: z.null().optional(),
    session: z.null().optional(),
    csrfToken: z.null().optional(),
  })
  .strict();

export type UnauthenticatedSessionData = z.infer<typeof UnauthenticatedSessionDataSchema>;

/**
 * Discriminated union for GET /api/v1/auth/session (A3).
 * Returns { authenticated: false } with HTTP 200 when logged out.
 */
export const AuthSessionResponseSchema = z.discriminatedUnion("authenticated", [
  AuthenticatedSessionDataSchema,
  UnauthenticatedSessionDataSchema,
]);

export type AuthSessionResponse = z.infer<typeof AuthSessionResponseSchema>;

export const AuthSessionEnvelopeSchema = createDataEnvelopeSchema(AuthSessionResponseSchema);

export type AuthSessionEnvelope = z.infer<typeof AuthSessionEnvelopeSchema>;

export const AuthenticatedSessionEnvelopeSchema = createDataEnvelopeSchema(
  AuthenticatedSessionDataSchema,
);

export type AuthenticatedSessionEnvelope = z.infer<typeof AuthenticatedSessionEnvelopeSchema>;

export const AuthLogoutDataSchema = z
  .object({
    revoked: z.literal(true),
  })
  .strict();

export type AuthLogoutData = z.infer<typeof AuthLogoutDataSchema>;

export const AuthLogoutEnvelopeSchema = createDataEnvelopeSchema(AuthLogoutDataSchema);

export type AuthLogoutEnvelope = z.infer<typeof AuthLogoutEnvelopeSchema>;
