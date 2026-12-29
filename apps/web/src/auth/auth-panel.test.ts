import type { UserProfile } from "@lector/contracts";
import { ALPHA_POLICY_VERSION } from "@lector/domain";
import { type ReactElement, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import {
  AuthGoogleButton,
  AuthPanel,
  GOOGLE_SIGN_IN_BUTTON_OPTIONS,
  type GoogleAccountsIdApi,
  deriveAuthView,
  isGoogleSignInConfigured,
  promptGoogleSignIn,
  shouldResetPromptBusy,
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

  it("returns ready when authenticated regardless of adultAttestedAt", () => {
    expect(
      deriveAuthView({
        status: "authenticated",
        user: makeUser({ eligibility: {} }),
      }),
    ).toBe("ready");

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

function renderWithContext(element: ReactElement): string {
  return renderToStaticMarkup(createElement(ContextMenuProvider, null, element));
}

describe("AuthPanel SSR rendering", () => {
  it("renders minimal signed-out view with Google entry and legal links, without alpha/region labels", () => {
    const html = renderWithContext(createElement(AuthPanel, { autoLoadSession: false }));
    expect(html).toContain('aria-label="Sign in to Lector"');
    expect(html).toContain("Read without distraction");
    expect(html).toContain("Sign in with Google");
    expect(html).toContain("<svg");
    expect(html).toContain("By signing in, you agree to our");
    expect(html).toContain('href="/privacy"');
    expect(html).toContain("Privacy Policy");
    expect(html).toContain('href="/terms"');
    expect(html).toContain("Terms of Service");
    expect(html).not.toMatch(/Your library and notes stay private/i);
    expect(html).not.toMatch(/Google Drive is optional/i);
    expect(html).not.toMatch(/India/i);
    expect(html).not.toMatch(/non-commercial/i);
    expect(html).not.toMatch(/alpha/i);
    expect(html).not.toMatch(/18\+/);
  });

  it("renders Google entry and inline legal notice without a card wrapper when embedded", () => {
    const html = renderWithContext(
      createElement(AuthPanel, { autoLoadSession: false, embedded: true }),
    );
    expect(html).toContain('aria-label="Sign in to Lector"');
    expect(html).toContain("Sign in with Google");
    expect(html).toContain("Privacy Policy");
    expect(html).toContain("Terms of Service");
    expect(html).not.toContain("lector-auth-card");
    expect(html).not.toContain("rounded-[20px]");
  });

  it("omits signed-out legal links when hideFootnote is true", () => {
    const html = renderWithContext(
      createElement(AuthPanel, { autoLoadSession: false, embedded: true, hideFootnote: true }),
    );
    expect(html).toContain("Sign in with Google");
    expect(html).not.toContain("Privacy Policy");
    expect(html).not.toContain("Terms of Service");
  });

  it("renders ready view directly for authenticated user without age consent screen", () => {
    const html = renderWithContext(
      createElement(AuthPanel, {
        autoLoadSession: false,
        initialUser: makeUser({ displayName: "Meera", eligibility: {} }),
      }),
    );
    expect(html).toContain("Welcome, Meera");
    expect(html).not.toContain("Before you start");
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toMatch(/18\+/);
  });

  it("renders ready view with display name, theme preference selector, Drive skip note, and Sign out", () => {
    const html = renderWithContext(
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
    expect(html).toContain('role="combobox"');
    expect(html).toContain('data-slot="select-trigger"');
    expect(html).not.toMatch(/<select(?![^>]*aria-hidden="true")/);
    expect(html).toMatch(/system/i);
    expect(html).toMatch(/Google Drive/i);
  });

  it("renders dedicated Google button container when googleClientId is configured", () => {
    const html = renderWithContext(
      createElement(AuthPanel, {
        autoLoadSession: false,
        googleClientId: "12345.apps.googleusercontent.com",
      }),
    );
    expect(html).toContain('data-testid="google-signin-button-container"');
    expect(html).toContain("Sign in with Google");
  });

  it("renders spinner and Signing in label in AuthGoogleButton when busy", () => {
    const idleHtml = renderToStaticMarkup(
      createElement(AuthGoogleButton, { busy: false, disabled: false, onClick: () => {} }),
    );
    expect(idleHtml).toContain("Sign in with Google");
    expect(idleHtml).not.toContain("Signing in…");
    expect(idleHtml).not.toContain("animate-spin");

    const busyHtml = renderToStaticMarkup(
      createElement(AuthGoogleButton, { busy: true, disabled: true, onClick: () => {} }),
    );
    expect(busyHtml).toContain("Signing in…");
    expect(busyHtml).toContain("animate-spin");
    expect(busyHtml).toContain('aria-busy="true"');
    expect(busyHtml).toContain("disabled");
    expect(busyHtml).not.toContain("Sign in with Google");
  });
});

describe("GIS button and prompt moment handling", () => {
  it("uses official standard outline large pill signin_with button config", () => {
    expect(GOOGLE_SIGN_IN_BUTTON_OPTIONS).toEqual({
      type: "standard",
      theme: "outline",
      size: "large",
      text: "signin_with",
      shape: "pill",
    });
  });

  it("resets busy when moment is not displayed, skipped, or dismissed", () => {
    expect(
      shouldResetPromptBusy({
        isNotDisplayed: () => true,
        isSkippedMoment: () => false,
        isDismissedMoment: () => false,
      }),
    ).toBe(true);
    expect(
      shouldResetPromptBusy({
        isNotDisplayed: () => false,
        isSkippedMoment: () => true,
        isDismissedMoment: () => false,
      }),
    ).toBe(true);
    expect(
      shouldResetPromptBusy({
        isNotDisplayed: () => false,
        isSkippedMoment: () => false,
        isDismissedMoment: () => true,
      }),
    ).toBe(true);
    expect(
      shouldResetPromptBusy({
        isNotDisplayed: () => false,
        isSkippedMoment: () => false,
        isDismissedMoment: () => false,
      }),
    ).toBe(false);
  });

  it("attaches momentListener when calling promptGoogleSignIn and triggers onUnavailable on notDisplayed", () => {
    const onUnavailable = vi.fn();
    const idApi: GoogleAccountsIdApi = {
      initialize: vi.fn(),
      prompt: (listener) => {
        listener?.({
          isNotDisplayed: () => true,
          isSkippedMoment: () => false,
          isDismissedMoment: () => false,
        });
      },
    };

    promptGoogleSignIn(idApi, onUnavailable);
    expect(onUnavailable).toHaveBeenCalledTimes(1);
    expect(onUnavailable).toHaveBeenCalledWith(
      expect.stringMatching(/Google Sign-In could not be displayed/i),
    );
  });
});
