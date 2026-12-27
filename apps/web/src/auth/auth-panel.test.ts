import type { UserProfile } from "@lector/contracts";
import { ALPHA_POLICY_VERSION } from "@lector/domain";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AuthPanel,
  buildOnboardingPatch,
  deriveAuthView,
  isGoogleSignInConfigured,
  toSafeErrorMessage,
} from "./AuthPanel.js";
import { AuthApiError } from "./api-client.js";

const USER_ID = "22222222-2222-4222-8222-222222222222";
const ISO_NOW = "2026-12-27T09:00:00.000Z";

function makeUser(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    id: USER_ID,
    status: "active",
    displayName: "Meera",
    interests: [],
    preferences: { theme: "system" },
    eligibility: {},
    onboardingComplete: false,
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    ...overrides,
  };
}

describe("deriveAuthView", () => {
  it("returns loading while checking session", () => {
    expect(deriveAuthView({ status: "loading", user: null })).toBe("loading");
  });

  it("returns signed_out when unauthenticated", () => {
    expect(deriveAuthView({ status: "signed_out", user: null })).toBe("signed_out");
  });

  it("returns onboarding when authenticated without adultAttestedAt", () => {
    expect(
      deriveAuthView({
        status: "authenticated",
        user: makeUser({ eligibility: {} }),
      }),
    ).toBe("onboarding");
  });

  it("returns ready when authenticated with adultAttestedAt set", () => {
    expect(
      deriveAuthView({
        status: "authenticated",
        user: makeUser({
          eligibility: { adultAttestedAt: ISO_NOW, alphaPolicyVersion: ALPHA_POLICY_VERSION },
          onboardingComplete: true,
        }),
      }),
    ).toBe("ready");
  });
});

describe("buildOnboardingPatch", () => {
  it("builds strict attestation payload without DOB or ID document fields", () => {
    const patch = buildOnboardingPatch(true, ALPHA_POLICY_VERSION);
    expect(patch).toEqual({
      attestAdult: true,
      acceptAlphaPolicyVersion: ALPHA_POLICY_VERSION,
    });
    expect("dateOfBirth" in patch).toBe(false);
    expect("idDocument" in patch).toBe(false);
    expect("country" in patch).toBe(false);
  });

  it("throws when user has not confirmed 18+ attestation", () => {
    expect(() => buildOnboardingPatch(false, ALPHA_POLICY_VERSION)).toThrow(/18\+/);
  });
});

describe("isGoogleSignInConfigured", () => {
  it("returns false for missing or blank client id", () => {
    expect(isGoogleSignInConfigured(undefined)).toBe(false);
    expect(isGoogleSignInConfigured("")).toBe(false);
    expect(isGoogleSignInConfigured("   ")).toBe(false);
  });

  it("returns true for non-empty client id", () => {
    expect(isGoogleSignInConfigured("12345.apps.googleusercontent.com")).toBe(true);
  });
});

describe("toSafeErrorMessage", () => {
  it("maps AuthApiError codes to friendly messages without leaking raw details", () => {
    const err = new AuthApiError(403, "CSRF_REJECTED", "Internal secret detail");
    expect(toSafeErrorMessage(err)).toMatch(/security check/i);
    expect(toSafeErrorMessage(err)).not.toContain("Internal secret detail");
  });

  it("returns generic fallback for unknown errors", () => {
    expect(toSafeErrorMessage(new Error("raw-token-abc"))).not.toContain("raw-token-abc");
  });
});

describe("AuthPanel SSR rendering", () => {
  it("renders signed-out view with Google entry, India alpha notice, and Drive-optional note", () => {
    const html = renderToStaticMarkup(createElement(AuthPanel, { autoLoadSession: false }));
    expect(html).toContain("Sign in with Google");
    expect(html).toMatch(/India/i);
    expect(html).toMatch(/non-commercial/i);
    expect(html).toMatch(/Google Drive/i);
    expect(html).toMatch(/optional/i);
  });

  it("renders onboarding view with 18+ checkbox and zero DOB/ID/geofence inputs", () => {
    const html = renderToStaticMarkup(
      createElement(AuthPanel, {
        autoLoadSession: false,
        initialUser: makeUser({ eligibility: {} }),
      }),
    );
    expect(html).toContain('type="checkbox"');
    expect(html).toMatch(/18\+/);
    expect(html).not.toMatch(/date of birth/i);
    expect(html).not.toMatch(/passport|aadhaar|pan card|id document/i);
    expect(html).not.toMatch(/geofenc|location permission/i);
  });

  it("renders ready view with display name, theme preference selector, Drive skip note, and Sign out", () => {
    const html = renderToStaticMarkup(
      createElement(AuthPanel, {
        autoLoadSession: false,
        initialUser: makeUser({
          displayName: "Meera Reader",
          eligibility: { adultAttestedAt: ISO_NOW, alphaPolicyVersion: ALPHA_POLICY_VERSION },
          onboardingComplete: true,
        }),
      }),
    );
    expect(html).toContain("Meera Reader");
    expect(html).toContain("Sign out");
    expect(html).toContain("<select");
    expect(html).toMatch(/light/i);
    expect(html).toMatch(/dark/i);
    expect(html).toMatch(/system/i);
    expect(html).toMatch(/Google Drive/i);
  });
});
