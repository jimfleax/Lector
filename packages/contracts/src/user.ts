import { z } from "zod";
import { PublicIdSchema, createDataEnvelopeSchema } from "./envelope.js";

const MAX_READER_SETTINGS_KEYS = 30;
const MAX_READER_SETTINGS_BYTES = 4096;
const MAX_PRIVACY_KEYS = 20;

export const UserStatusSchema = z.enum(["active", "deleting", "deleted", "suspended"]);

export type UserStatus = z.infer<typeof UserStatusSchema>;

export const ThemePreferenceSchema = z.enum(["light", "dark", "system"]);

export type ThemePreference = z.infer<typeof ThemePreferenceSchema>;

export const ProgressDisplayMetricSchema = z.enum([
  "percentage",
  "location",
  "time-left-in-chapter",
  "time-left-in-book",
  "page",
]);

export type ProgressDisplayMetricDto = z.infer<typeof ProgressDisplayMetricSchema>;

export const ReadingSpeedWpmSchema = z.number().int().min(60).max(900);

export const OfflineRetentionDaysSchema = z.union([
  z.literal(3),
  z.literal(7),
  z.literal(14),
  z.literal(30),
]);

export type OfflineRetentionDays = z.infer<typeof OfflineRetentionDaysSchema>;

export const ReaderSettingsSchema = z
  .record(z.string().min(1).max(64), z.unknown())
  .refine((value) => Object.keys(value).length <= MAX_READER_SETTINGS_KEYS, {
    message: `defaultReaderSettings must have at most ${MAX_READER_SETTINGS_KEYS} keys`,
  })
  .refine((value) => JSON.stringify(value).length <= MAX_READER_SETTINGS_BYTES, {
    message: `defaultReaderSettings must not exceed ${MAX_READER_SETTINGS_BYTES} bytes`,
  });

export type ReaderSettings = z.infer<typeof ReaderSettingsSchema>;

/**
 * Backward-compatible privacy preferences record.
 * Accepts canonical Phase 7 boolean keys (`personalizedHome`, `includeAiHistoryInExport`,
 * `minimalDiagnosticsOnly`, `shareAnonymousCrashReports`) as well as existing legacy boolean keys.
 */
export const PrivacyPreferencesSchema = z
  .record(z.string().min(1).max(64), z.boolean())
  .and(
    z
      .object({
        personalizedHome: z.boolean().optional(),
        includeAiHistoryInExport: z.boolean().optional(),
        minimalDiagnosticsOnly: z.boolean().optional(),
        shareAnonymousCrashReports: z.boolean().optional(),
      })
      .passthrough(),
  )
  .refine((value) => Object.keys(value).length <= MAX_PRIVACY_KEYS, {
    message: `privacy must have at most ${MAX_PRIVACY_KEYS} keys`,
  });

export type PrivacyPreferences = z.infer<typeof PrivacyPreferencesSchema>;

export const UserPreferencesSchema = z
  .object({
    theme: ThemePreferenceSchema.optional(),
    language: z.string().min(2).max(35).optional(),
    defaultReaderSettings: ReaderSettingsSchema.optional(),
    privacy: PrivacyPreferencesSchema.optional(),
    offlineRetentionDays: OfflineRetentionDaysSchema.optional(),
    progressMetric: ProgressDisplayMetricSchema.optional(),
    readingSpeedWpm: ReadingSpeedWpmSchema.optional(),
    driveAutoUpload: z.boolean().optional(),
  })
  .strict();

export type UserPreferences = z.infer<typeof UserPreferencesSchema>;

/**
 * Minimal alpha eligibility attestation (D-64 / D-68 / D-69).
 * Deliberately excludes date of birth, ID documents, and geofencing fields.
 */
export const UserEligibilitySchema = z
  .object({
    adultAttestedAt: z.string().datetime().nullable().optional(),
    alphaPolicyVersion: z.string().min(1).max(64).nullable().optional(),
  })
  .strict();

export type UserEligibility = z.infer<typeof UserEligibilitySchema>;

const HttpsUrlSchema = z
  .string()
  .url()
  .max(2048)
  .refine((url) => url.startsWith("https://"), {
    message: "avatarUrl must use https://",
  });

/**
 * Public user profile DTO. Never includes internal _id, providerSubject, or raw tokens.
 */
export const UserProfileSchema = z
  .object({
    id: PublicIdSchema,
    status: UserStatusSchema,
    displayName: z.string().min(1).max(120).optional(),
    email: z.string().email().max(254).optional(),
    avatarUrl: HttpsUrlSchema.optional(),
    interests: z.array(z.string().min(1).max(64)).max(50),
    preferences: UserPreferencesSchema,
    eligibility: UserEligibilitySchema,
    onboardingComplete: z.boolean(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export type UserProfile = z.infer<typeof UserProfileSchema>;

export const UserProfileEnvelopeSchema = createDataEnvelopeSchema(UserProfileSchema);

export type UserProfileEnvelope = z.infer<typeof UserProfileEnvelopeSchema>;

/**
 * Strict PATCH /api/v1/users/me request body.
 * Rejects unknown or authority-spoofing fields (ownerId, _id, email, role, status, etc.).
 */
export const UpdateMeRequestSchema = z
  .object({
    displayName: z.string().trim().min(1).max(120).optional(),
    preferences: UserPreferencesSchema.optional(),
    interests: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
    attestAdult: z.literal(true).optional(),
    acceptAlphaPolicyVersion: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

export type UpdateMeRequest = z.infer<typeof UpdateMeRequestSchema>;
