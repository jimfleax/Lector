import { describe, expect, it } from "vitest";
import {
  type ExternalIdentityProvider,
  type ExternalIdentityRecord,
  isSessionActive,
  type SessionRecord,
  type ThemePreference,
  type UserPreferences,
  type UserRecord,
  type UserStatus,
} from "./index.js";

function makeSession(overrides: Partial<SessionRecord> = {}): SessionRecord {
  const issuedAt = new Date("2026-12-01T00:00:00.000Z");
  const expiresAt = new Date("2026-12-31T00:00:00.000Z");
  return {
    publicId: "11111111-1111-4111-8111-111111111111",
    tokenHash: "a".repeat(64),
    userId: "22222222-2222-4222-8222-222222222222",
    platform: "web",
    sessionVersion: 1,
    issuedAt,
    lastUsedAt: issuedAt,
    expiresAt,
    ...overrides,
  };
}

function makeUser(overrides: Partial<UserRecord> = {}): UserRecord {
  const now = new Date("2026-12-10T00:00:00.000Z");
  return {
    publicId: "22222222-2222-4222-8222-222222222222",
    status: "active",
    interests: [],
    preferences: {},
    createdAt: now,
    updatedAt: now,
    schemaVersion: 1,
    ...overrides,
  };
}

describe("identity domain types", () => {
  it("supports user statuses, theme preferences, and google identity provider", () => {
    const statuses: readonly UserStatus[] = ["active", "deleting", "deleted", "suspended"];
    const themes: readonly ThemePreference[] = ["light", "dark", "system"];
    const provider: ExternalIdentityProvider = "google";

    const preferences: UserPreferences = {
      theme: themes[2],
      language: "en-IN",
      defaultReaderSettings: { fontSize: 16 },
      privacy: { analytics: false },
    };
    const identity: ExternalIdentityRecord = {
      userId: "22222222-2222-4222-8222-222222222222",
      provider,
      providerSubject: "google-sub-123456",
      email: "reader@example.com",
      emailVerified: true,
      displayName: "Reader",
      avatarUrl: "https://example.com/avatar.png",
      createdAt: new Date("2026-12-10T00:00:00.000Z"),
      updatedAt: new Date("2026-12-10T00:00:00.000Z"),
    };
    const user = makeUser({ status: statuses[0] ?? "active", preferences });

    expect(statuses).toHaveLength(4);
    expect(themes).toHaveLength(3);
    expect(identity.provider).toBe("google");
    expect(user.preferences.theme).toBe("system");
    expect("eligibility" in user).toBe(false);
  });

  it("allows explicit undefined for optional fields under exactOptionalPropertyTypes", () => {
    const session = makeSession({
      deviceLabel: undefined,
      revokedAt: undefined,
    });
    const user = makeUser({
      displayName: undefined,
      email: undefined,
      avatarUrl: undefined,
      preferences: {
        theme: undefined,
        language: undefined,
        defaultReaderSettings: undefined,
        privacy: undefined,
        driveAutoUpload: undefined,
      },
    });

    expect(session.deviceLabel).toBeUndefined();
    expect(user.email).toBeUndefined();
  });

  it("supports optional driveAutoUpload preference", () => {
    const enabled = makeUser({ preferences: { driveAutoUpload: true } });
    const disabled = makeUser({ preferences: { driveAutoUpload: false } });
    const omitted = makeUser({ preferences: {} });

    expect(enabled.preferences.driveAutoUpload).toBe(true);
    expect(disabled.preferences.driveAutoUpload).toBe(false);
    expect(omitted.preferences.driveAutoUpload).toBeUndefined();
  });
});

describe("isSessionActive", () => {
  it("returns true for an unrevoked session expiring after now", () => {
    const session = makeSession();
    const now = new Date("2026-12-15T12:00:00.000Z");

    expect(isSessionActive(session, now)).toBe(true);
  });

  it("returns false when now equals expiresAt (boundary expiry)", () => {
    const expiresAt = new Date("2026-12-31T00:00:00.000Z");
    const session = makeSession({ expiresAt });

    expect(isSessionActive(session, new Date(expiresAt.getTime()))).toBe(false);
  });

  it("returns false for an expired session", () => {
    const session = makeSession({
      expiresAt: new Date("2026-12-10T00:00:00.000Z"),
    });
    const now = new Date("2026-12-10T00:00:00.001Z");

    expect(isSessionActive(session, now)).toBe(false);
  });

  it("returns false for a revoked session even before expiry", () => {
    const session = makeSession({
      revokedAt: new Date("2026-12-05T00:00:00.000Z"),
    });
    const now = new Date("2026-12-15T00:00:00.000Z");

    expect(isSessionActive(session, now)).toBe(false);
  });

  it("returns false for invalid session expiresAt or now timestamps", () => {
    const validSession = makeSession();
    const invalidSession = makeSession({ expiresAt: new Date(Number.NaN) });

    expect(isSessionActive(validSession, new Date(Number.NaN))).toBe(false);
    expect(isSessionActive(invalidSession, new Date("2026-12-15T00:00:00.000Z"))).toBe(false);
  });

  it("does not mutate the session or now date", () => {
    const session = makeSession();
    const now = new Date("2026-12-15T00:00:00.000Z");
    const beforeExpires = session.expiresAt.getTime();
    const beforeNow = now.getTime();

    isSessionActive(session, now);

    expect(session.expiresAt.getTime()).toBe(beforeExpires);
    expect(now.getTime()).toBe(beforeNow);
    expect(session.revokedAt).toBeUndefined();
  });
});
