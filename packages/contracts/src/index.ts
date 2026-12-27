/**
 * @lector/contracts
 * Shared Zod request/response schemas and API DTOs.
 */
export {
  type ErrorEnvelope,
  ErrorEnvelopeSchema,
  PublicIdSchema,
  type ResponseMeta,
  ResponseMetaSchema,
  createDataEnvelopeSchema,
  createPaginatedEnvelopeSchema,
} from "./envelope.js";

export {
  type HealthCheckStatus,
  HealthCheckStatusSchema,
  type HealthData,
  HealthDataSchema,
  type HealthEnvelope,
  HealthEnvelopeSchema,
  type HealthResponse,
  HealthResponseSchema,
} from "./health.js";

export {
  type PrivacyPreferences,
  PrivacyPreferencesSchema,
  type ReaderSettings,
  ReaderSettingsSchema,
  type ThemePreference,
  ThemePreferenceSchema,
  type UpdateMeRequest,
  UpdateMeRequestSchema,
  type UserEligibility,
  UserEligibilitySchema,
  type UserPreferences,
  UserPreferencesSchema,
  type UserProfile,
  type UserProfileEnvelope,
  UserProfileEnvelopeSchema,
  UserProfileSchema,
  type UserStatus,
  UserStatusSchema,
} from "./user.js";

export {
  type AuthLogoutData,
  AuthLogoutDataSchema,
  type AuthLogoutEnvelope,
  AuthLogoutEnvelopeSchema,
  type AuthSessionEnvelope,
  AuthSessionEnvelopeSchema,
  type AuthSessionResponse,
  AuthSessionResponseSchema,
  type AuthenticatedSessionData,
  AuthenticatedSessionDataSchema,
  type AuthenticatedSessionEnvelope,
  AuthenticatedSessionEnvelopeSchema,
  type DevicePlatform,
  DevicePlatformSchema,
  type ErrorCode,
  ErrorCodeSchema,
  type GoogleAuthRequest,
  GoogleAuthRequestSchema,
  type SessionSummary,
  SessionSummarySchema,
  type UnauthenticatedSessionData,
  UnauthenticatedSessionDataSchema,
} from "./auth.js";
