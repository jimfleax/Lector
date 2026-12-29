import { describe, expect, it } from "vitest";
import {
  AuthLogoutDataSchema,
  AuthLogoutEnvelopeSchema,
  AuthSessionEnvelopeSchema,
  AuthSessionResponseSchema,
  AuthenticatedSessionEnvelopeSchema,
  ErrorCodeSchema,
  GoogleAuthRequestSchema,
  HealthDataSchema,
  HealthEnvelopeSchema,
  SessionSummarySchema,
  UpdateMeRequestSchema,
  UserEligibilitySchema,
  UserPreferencesSchema,
  UserProfileEnvelopeSchema,
  UserProfileSchema,
} from "./index.js";

const VALID_UUID = "550e8400-e293-41d4-a716-446655440000";
const VALID_SESSION_UUID = "660e8400-e293-41d4-a716-446655440001";
const VALID_TIMESTAMP = "2026-12-27T08:00:00.000Z";
const VALID_EXPIRES_AT = "2027-01-26T08:00:00.000Z";

function makeValidUser() {
  return {
    id: VALID_UUID,
    status: "active" as const,
    displayName: "Ada Lovelace",
    email: "ada@example.com",
    avatarUrl: "https://example.com/avatar.png",
    interests: ["history", "science"],
    preferences: {
      theme: "dark" as const,
      language: "en-IN",
      defaultReaderSettings: { fontSize: 18 },
      privacy: { analyticsOptIn: false },
    },
    eligibility: {
      adultAttestedAt: VALID_TIMESTAMP,
      alphaPolicyVersion: "2026-12-alpha-1",
    },
    onboardingComplete: true,
    createdAt: VALID_TIMESTAMP,
    updatedAt: VALID_TIMESTAMP,
  };
}

function makeValidSession() {
  return {
    sessionId: VALID_SESSION_UUID,
    platform: "web" as const,
    issuedAt: VALID_TIMESTAMP,
    expiresAt: VALID_EXPIRES_AT,
    deviceLabel: "Chrome on Linux",
  };
}

describe("ErrorCodeSchema", () => {
  it("accepts all documented Phase 1 error codes", () => {
    const codes = [
      "VALIDATION_ERROR",
      "UNAUTHENTICATED",
      "FORBIDDEN",
      "CSRF_REJECTED",
      "INVALID_ID_TOKEN",
      "ACCOUNT_UNAVAILABLE",
      "CONFIG_UNAVAILABLE",
      "NOT_FOUND",
      "INTERNAL_ERROR",
    ];
    for (const code of codes) {
      expect(ErrorCodeSchema.safeParse(code).success).toBe(true);
    }
  });

  it("rejects unknown error codes", () => {
    expect(ErrorCodeSchema.safeParse("SOMETHING_ELSE").success).toBe(false);
  });
});

describe("GoogleAuthRequestSchema", () => {
  it("accepts valid payload with optional fields and defaults platform to web", () => {
    const parsed = GoogleAuthRequestSchema.parse({
      idToken: "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.payload.signature",
    });
    expect(parsed.platform).toBe("web");

    expect(
      GoogleAuthRequestSchema.safeParse({
        idToken: "valid-token-value",
        deviceLabel: "Firefox Linux",
        platform: "desktop",
        nonce: "nonce-123",
      }).success,
    ).toBe(true);
  });

  it("rejects empty, whitespace-only, or oversized idToken", () => {
    expect(GoogleAuthRequestSchema.safeParse({ idToken: "" }).success).toBe(false);
    expect(GoogleAuthRequestSchema.safeParse({ idToken: "   " }).success).toBe(false);
    expect(GoogleAuthRequestSchema.safeParse({ idToken: "a".repeat(4097) }).success).toBe(false);
  });

  it("rejects oversized deviceLabel, invalid platform, and unknown fields", () => {
    expect(
      GoogleAuthRequestSchema.safeParse({
        idToken: "valid-token",
        deviceLabel: "x".repeat(65),
      }).success,
    ).toBe(false);
    expect(
      GoogleAuthRequestSchema.safeParse({
        idToken: "valid-token",
        platform: "ios",
      }).success,
    ).toBe(false);
    expect(
      GoogleAuthRequestSchema.safeParse({
        idToken: "valid-token",
        email: "spoof@example.com",
      }).success,
    ).toBe(false);
  });
});

describe("SessionSummarySchema", () => {
  it("accepts valid session summary without secrets", () => {
    expect(SessionSummarySchema.safeParse(makeValidSession()).success).toBe(true);
  });

  it("rejects internal _id, tokenHash, or raw token fields", () => {
    expect(
      SessionSummarySchema.safeParse({
        ...makeValidSession(),
        _id: "507f1f77bcf86cd799439011",
      }).success,
    ).toBe(false);
    expect(
      SessionSummarySchema.safeParse({
        ...makeValidSession(),
        tokenHash: "deadbeef",
      }).success,
    ).toBe(false);
    expect(
      SessionSummarySchema.safeParse({
        ...makeValidSession(),
        rawSessionToken: "secret",
      }).success,
    ).toBe(false);
  });
});

describe("AuthSessionResponseSchema (A3)", () => {
  it("accepts authenticated session payload with user, session, and csrfToken", () => {
    const result = AuthSessionResponseSchema.safeParse({
      authenticated: true,
      user: makeValidUser(),
      session: makeValidSession(),
      csrfToken: "csrf-token-value",
    });
    expect(result.success).toBe(true);
  });

  it("accepts logged-out payload with minimal or null fields per A3", () => {
    expect(AuthSessionResponseSchema.safeParse({ authenticated: false }).success).toBe(true);
    expect(
      AuthSessionResponseSchema.safeParse({
        authenticated: false,
        user: null,
        session: null,
        csrfToken: null,
      }).success,
    ).toBe(true);
  });

  it("rejects authenticated: true missing user or session", () => {
    expect(
      AuthSessionResponseSchema.safeParse({
        authenticated: true,
        session: makeValidSession(),
      }).success,
    ).toBe(false);
    expect(
      AuthSessionResponseSchema.safeParse({
        authenticated: true,
        user: makeValidUser(),
      }).success,
    ).toBe(false);
  });

  it("rejects authenticated: false with non-null user", () => {
    expect(
      AuthSessionResponseSchema.safeParse({
        authenticated: false,
        user: makeValidUser(),
      }).success,
    ).toBe(false);
  });

  it("validates envelope wrappers", () => {
    expect(
      AuthSessionEnvelopeSchema.safeParse({
        data: { authenticated: false, user: null, session: null },
        meta: { requestId: VALID_UUID },
      }).success,
    ).toBe(true);

    expect(
      AuthenticatedSessionEnvelopeSchema.safeParse({
        data: {
          authenticated: true,
          user: makeValidUser(),
          session: makeValidSession(),
          csrfToken: "csrf-token-value",
        },
        meta: { requestId: VALID_UUID },
      }).success,
    ).toBe(true);
  });
});

describe("AuthLogoutDataSchema and AuthLogoutEnvelopeSchema", () => {
  it("accepts { revoked: true } wrapped in envelope", () => {
    expect(AuthLogoutDataSchema.safeParse({ revoked: true }).success).toBe(true);
    expect(
      AuthLogoutEnvelopeSchema.safeParse({
        data: { revoked: true },
        meta: { requestId: VALID_UUID },
      }).success,
    ).toBe(true);
  });

  it("rejects { revoked: false } and unknown fields", () => {
    expect(AuthLogoutDataSchema.safeParse({ revoked: false }).success).toBe(false);
    expect(AuthLogoutDataSchema.safeParse({ revoked: true, extra: 1 }).success).toBe(false);
  });
});

describe("UserProfileSchema, UserPreferencesSchema, and UserEligibilitySchema", () => {
  it("accepts valid user profile and envelope", () => {
    expect(UserProfileSchema.safeParse(makeValidUser()).success).toBe(true);
    expect(
      UserProfileEnvelopeSchema.safeParse({
        data: makeValidUser(),
        meta: { requestId: VALID_UUID },
      }).success,
    ).toBe(true);
  });

  it("rejects internal _id, providerSubject, tokenHash, and non-UUID id", () => {
    expect(
      UserProfileSchema.safeParse({ ...makeValidUser(), _id: "507f1f77bcf86cd799439011" }).success,
    ).toBe(false);
    expect(
      UserProfileSchema.safeParse({ ...makeValidUser(), providerSubject: "google-sub-123" })
        .success,
    ).toBe(false);
    expect(UserProfileSchema.safeParse({ ...makeValidUser(), tokenHash: "abc" }).success).toBe(
      false,
    );
    expect(UserProfileSchema.safeParse({ ...makeValidUser(), id: "not-a-uuid" }).success).toBe(
      false,
    );
  });

  it("rejects non-https avatarUrl", () => {
    expect(
      UserProfileSchema.safeParse({ ...makeValidUser(), avatarUrl: "http://example.com/a.png" })
        .success,
    ).toBe(false);
  });

  it("rejects oversized defaultReaderSettings and privacy maps", () => {
    const tooManyKeys: Record<string, number> = {};
    for (let i = 0; i < 31; i += 1) {
      tooManyKeys[`k${i}`] = i;
    }
    expect(UserPreferencesSchema.safeParse({ defaultReaderSettings: tooManyKeys }).success).toBe(
      false,
    );

    expect(
      UserPreferencesSchema.safeParse({
        defaultReaderSettings: { blob: "x".repeat(4097) },
      }).success,
    ).toBe(false);

    const tooManyPrivacyKeys: Record<string, boolean> = {};
    for (let i = 0; i < 21; i += 1) {
      tooManyPrivacyKeys[`p${i}`] = true;
    }
    expect(UserPreferencesSchema.safeParse({ privacy: tooManyPrivacyKeys }).success).toBe(false);
  });

  it("validates minimal UserEligibilitySchema and rejects DOB/ID fields", () => {
    expect(
      UserEligibilitySchema.safeParse({
        adultAttestedAt: VALID_TIMESTAMP,
        alphaPolicyVersion: "2026-12-alpha-1",
      }).success,
    ).toBe(true);
    expect(UserEligibilitySchema.safeParse({}).success).toBe(true);
    expect(UserEligibilitySchema.safeParse({ dateOfBirth: "2000-01-01" }).success).toBe(false);
  });
});

describe("UpdateMeRequestSchema (strict PATCH /users/me)", () => {
  it("accepts allowed profile, preferences, interests, and attestation updates", () => {
    expect(
      UpdateMeRequestSchema.safeParse({
        displayName: "Grace Hopper",
        interests: ["computing"],
        preferences: { theme: "light", language: "en" },
        attestAdult: true,
        acceptAlphaPolicyVersion: "2026-12-alpha-1",
      }).success,
    ).toBe(true);
  });

  it("rejects ownerId, userId, _id, id, email, role, status, schemaVersion, adultAttestedAt", () => {
    const forbiddenFields: Array<Record<string, unknown>> = [
      { ownerId: VALID_UUID },
      { userId: VALID_UUID },
      { _id: "507f1f77bcf86cd799439011" },
      { id: VALID_UUID },
      { email: "attacker@example.com" },
      { role: "admin" },
      { status: "active" },
      { schemaVersion: 99 },
      { adultAttestedAt: VALID_TIMESTAMP },
      { providerSubject: "sub-123" },
      { dateOfBirth: "1990-01-01" },
    ];
    for (const payload of forbiddenFields) {
      expect(UpdateMeRequestSchema.safeParse(payload).success).toBe(false);
    }
  });

  it("rejects attestAdult: false", () => {
    expect(UpdateMeRequestSchema.safeParse({ attestAdult: false }).success).toBe(false);
  });
});

describe("HealthDataSchema checks status union (A3)", () => {
  it("accepts ok, degraded, unconfigured, and unavailable check values", () => {
    const base = {
      status: "ok" as const,
      service: "lector-api" as const,
      version: "0.1.0",
      timestamp: VALID_TIMESTAMP,
    };
    for (const checkStatus of ["ok", "degraded", "unconfigured", "unavailable"] as const) {
      expect(
        HealthDataSchema.safeParse({
          ...base,
          checks: { database: checkStatus },
        }).success,
      ).toBe(true);
    }
    expect(
      HealthEnvelopeSchema.safeParse({
        data: { ...base, status: "degraded", checks: { database: "unavailable" } },
        meta: { requestId: VALID_UUID },
      }).success,
    ).toBe(true);
  });

  it("rejects unknown health check status values", () => {
    expect(
      HealthDataSchema.safeParse({
        status: "ok",
        service: "lector-api",
        version: "0.1.0",
        timestamp: VALID_TIMESTAMP,
        checks: { database: "exploding" },
      }).success,
    ).toBe(false);
  });
});

describe("UserPreferencesSchema reading metrics fields", () => {
  it("accepts valid progressMetric and readingSpeedWpm and rejects invalid values", () => {
    for (const metric of [
      "percentage",
      "location",
      "time-left-in-chapter",
      "time-left-in-book",
      "page",
    ] as const) {
      expect(
        UserPreferencesSchema.safeParse({
          progressMetric: metric,
          readingSpeedWpm: 250,
        }).success,
      ).toBe(true);
    }
    expect(UserPreferencesSchema.safeParse({ progressMetric: "words" }).success).toBe(false);
    expect(UserPreferencesSchema.safeParse({ readingSpeedWpm: 59 }).success).toBe(false);
    expect(UserPreferencesSchema.safeParse({ readingSpeedWpm: 901 }).success).toBe(false);
    expect(UserPreferencesSchema.safeParse({ readingSpeedWpm: 250.5 }).success).toBe(false);
  });

  it("accepts optional boolean driveAutoUpload and rejects non-boolean values", () => {
    expect(UserPreferencesSchema.safeParse({}).success).toBe(true);
    expect(UserPreferencesSchema.safeParse({ driveAutoUpload: true }).success).toBe(true);
    expect(UserPreferencesSchema.safeParse({ driveAutoUpload: false }).success).toBe(true);
    expect(UserPreferencesSchema.safeParse({ driveAutoUpload: "yes" }).success).toBe(false);
    expect(UserPreferencesSchema.safeParse({ driveAutoUpload: 1 }).success).toBe(false);
  });
});
