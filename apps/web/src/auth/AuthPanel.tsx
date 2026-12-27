import type { ThemePreference, UpdateMeRequest, UserProfile } from "@lector/contracts";
import { ALPHA_POLICY_VERSION } from "@lector/domain";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getWebEnv } from "../env.js";
import { type AuthApiClient, AuthApiError, createAuthApiClient } from "./api-client.js";

export const GIS_SCRIPT_SRC = "https://accounts.google.com/gsi/client";

export type AuthStatus = "loading" | "signed_out" | "authenticated";
export type AuthView = "loading" | "signed_out" | "onboarding" | "ready";

export interface AuthViewState {
  readonly status: AuthStatus;
  readonly user: UserProfile | null;
}

export interface AuthPanelProps {
  readonly client?: AuthApiClient;
  readonly googleClientId?: string;
  readonly autoLoadSession?: boolean;
  readonly alphaPolicyVersion?: string;
  readonly initialUser?: UserProfile | null;
  readonly onAuthStateChange?: (view: AuthView, user: UserProfile | null) => void;
  readonly onBeforeLogout?: () => Promise<boolean> | boolean;
}

export interface PromptMomentNotification {
  isNotDisplayed(): boolean;
  isSkippedMoment(): boolean;
  isDismissedMoment(): boolean;
  getNotDisplayedReason?(): string;
  getSkippedReason?(): string;
  getDismissedReason?(): string;
}

export interface GoogleButtonOptions {
  readonly type: "standard" | "icon";
  readonly theme: "outline" | "filled_blue" | "filled_black";
  readonly size: "large" | "medium" | "small";
  readonly text: "signin_with" | "signup_with" | "continue_with" | "signin";
}

export const GOOGLE_SIGN_IN_BUTTON_OPTIONS: GoogleButtonOptions = {
  type: "standard",
  theme: "outline",
  size: "large",
  text: "signin_with",
};

export interface GoogleAccountsIdApi {
  initialize(config: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    nonce?: string;
  }): void;
  renderButton?(parent: HTMLElement, options: GoogleButtonOptions): void;
  prompt(momentListener?: (notification: PromptMomentNotification) => void): void;
}

export function shouldResetPromptBusy(notification: PromptMomentNotification): boolean {
  return (
    notification.isNotDisplayed() ||
    notification.isSkippedMoment() ||
    notification.isDismissedMoment()
  );
}

export function promptGoogleSignIn(
  idApi: GoogleAccountsIdApi,
  onUnavailable: (message: string) => void,
): void {
  idApi.prompt((notification) => {
    if (shouldResetPromptBusy(notification)) {
      onUnavailable(
        "Google Sign-In could not be displayed. Please try again or check browser popup/third-party sign-in settings.",
      );
    }
  });
}

interface WindowWithGoogle extends Window {
  google?: {
    accounts?: {
      id?: GoogleAccountsIdApi;
    };
  };
}

let gisLoadPromise: Promise<void> | undefined;

export function deriveAuthView(state: AuthViewState): AuthView {
  if (state.status === "loading") {
    return "loading";
  }
  if (state.status === "signed_out" || state.user === null) {
    return "signed_out";
  }
  if (!state.user.eligibility.adultAttestedAt) {
    return "onboarding";
  }
  return "ready";
}

export function buildOnboardingPatch(
  attestAdult: boolean,
  alphaPolicyVersion: string,
): UpdateMeRequest {
  if (!attestAdult) {
    throw new Error("Please confirm you are 18+ to continue.");
  }
  return {
    attestAdult: true,
    acceptAlphaPolicyVersion: alphaPolicyVersion,
  };
}

export function isGoogleSignInConfigured(googleClientId: string | undefined): boolean {
  return typeof googleClientId === "string" && googleClientId.trim().length > 0;
}

export function toSafeErrorMessage(error: unknown): string {
  if (error instanceof AuthApiError) {
    switch (error.code) {
      case "CSRF_REJECTED":
        return "Security check failed. Please refresh the page and try again.";
      case "UNAUTHENTICATED":
        return "Your session expired. Please sign in again.";
      case "INVALID_ID_TOKEN":
        return "Google sign-in could not be verified. Please try again.";
      case "ACCOUNT_UNAVAILABLE":
        return "This account is currently unavailable.";
      case "CONFIG_UNAVAILABLE":
        return "Sign-in is not yet configured on the server.";
      case "VALIDATION_ERROR":
        return "Please check your input and try again.";
      default:
        return "Unable to complete the request. Please try again.";
    }
  }
  return "Something went wrong. Please try again.";
}

export function loadGoogleIdentityScript(): Promise<void> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.reject(new Error("Google Sign-In is only available in the browser."));
  }
  const win = window as WindowWithGoogle;
  if (win.google?.accounts?.id) {
    return Promise.resolve();
  }
  if (gisLoadPromise !== undefined) {
    return gisLoadPromise;
  }

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_SRC}"]`);
    if (existing !== null) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => {
          gisLoadPromise = undefined;
          reject(new Error("Failed to load Google Sign-In script."));
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement("script");
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener(
      "error",
      () => {
        gisLoadPromise = undefined;
        reject(new Error("Failed to load Google Sign-In script."));
      },
      { once: true },
    );
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

const cardStyle = {
  border: "1px solid #d4d4d8",
  borderRadius: 12,
  padding: "1.5rem",
  backgroundColor: "#ffffff",
  color: "#18181b",
  maxWidth: 520,
  width: "100%",
  boxSizing: "border-box" as const,
};

const noteStyle = {
  fontSize: "0.9rem",
  color: "#52525b",
  lineHeight: 1.5,
  margin: "0.75rem 0 0",
};

const primaryButtonStyle = {
  appearance: "none" as const,
  border: "1px solid #18181b",
  borderRadius: 8,
  backgroundColor: "#18181b",
  color: "#ffffff",
  padding: "0.65rem 1.1rem",
  fontSize: "0.95rem",
  fontWeight: 600,
  cursor: "pointer",
};

const secondaryButtonStyle = {
  appearance: "none" as const,
  border: "1px solid #a1a1aa",
  borderRadius: 8,
  backgroundColor: "#ffffff",
  color: "#18181b",
  padding: "0.6rem 1rem",
  fontSize: "0.9rem",
  fontWeight: 500,
  cursor: "pointer",
};

const errorBoxStyle = {
  marginTop: "0.75rem",
  padding: "0.65rem 0.85rem",
  borderRadius: 8,
  border: "1px solid #fca5a5",
  backgroundColor: "#fef2f2",
  color: "#991b1b",
  fontSize: "0.9rem",
};

export function AuthPanel({
  client,
  googleClientId,
  autoLoadSession = false,
  alphaPolicyVersion = ALPHA_POLICY_VERSION,
  initialUser = null,
  onAuthStateChange,
  onBeforeLogout,
}: AuthPanelProps) {
  const apiClient = useMemo(
    () => client ?? createAuthApiClient({ baseUrl: getWebEnv().apiBaseUrl }),
    [client],
  );

  const [status, setStatus] = useState<AuthStatus>(() => {
    if (initialUser !== null) {
      return "authenticated";
    }
    return autoLoadSession ? "loading" : "signed_out";
  });
  const [user, setUser] = useState<UserProfile | null>(initialUser);
  const [adultAttested, setAdultAttested] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [gisButtonRendered, setGisButtonRendered] = useState(false);
  const [gisFallbackVisible, setGisFallbackVisible] = useState(false);

  const googleButtonRef = useRef<HTMLDivElement | null>(null);
  const initializedClientIdRef = useRef<string | null>(null);
  const handleCredentialRef = useRef<(credential?: string) => void>(() => {});

  const refreshFromServer = useCallback(async () => {
    setStatus("loading");
    setErrorMessage(null);
    try {
      const session = await apiClient.getSession();
      if (session.authenticated) {
        setUser(session.user);
        setStatus("authenticated");
      } else {
        setUser(null);
        setStatus("signed_out");
      }
    } catch (error) {
      setUser(null);
      setStatus("signed_out");
      setErrorMessage(toSafeErrorMessage(error));
    }
  }, [apiClient]);

  useEffect(() => {
    if (!autoLoadSession) {
      return;
    }
    void refreshFromServer();
  }, [autoLoadSession, refreshFromServer]);

  const handleCredential = useCallback(
    (credential?: string) => {
      if (!credential) {
        setErrorMessage("Google sign-in was cancelled.");
        setBusy(false);
        return;
      }
      setBusy(true);
      setErrorMessage(null);
      void (async () => {
        try {
          const session = await apiClient.signInWithGoogle({
            idToken: credential,
            platform: "web",
          });
          setUser(session.user);
          setStatus("authenticated");
          setErrorMessage(null);
        } catch (error) {
          setErrorMessage(toSafeErrorMessage(error));
        } finally {
          setBusy(false);
        }
      })();
    },
    [apiClient],
  );

  handleCredentialRef.current = handleCredential;

  const ensureGoogleInitialized = useCallback((idApi: GoogleAccountsIdApi, clientId: string) => {
    if (initializedClientIdRef.current === clientId) {
      return;
    }
    idApi.initialize({
      client_id: clientId,
      callback: (response) => {
        handleCredentialRef.current(response.credential);
      },
    });
    initializedClientIdRef.current = clientId;
  }, []);

  const view = deriveAuthView({ status, user });
  const configured = isGoogleSignInConfigured(googleClientId);
  const trimmedClientId = googleClientId?.trim() ?? "";

  useEffect(() => {
    if (view !== "signed_out" || !configured || !trimmedClientId) {
      setGisButtonRendered(false);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        await loadGoogleIdentityScript();
        if (cancelled) {
          return;
        }
        const idApi = (window as WindowWithGoogle).google?.accounts?.id;
        if (!idApi) {
          setGisButtonRendered(false);
          setGisFallbackVisible(true);
          setErrorMessage("Google Sign-In could not be loaded. Please try again.");
          setBusy(false);
          return;
        }

        ensureGoogleInitialized(idApi, trimmedClientId);

        const container = googleButtonRef.current;
        if (typeof idApi.renderButton === "function" && container !== null) {
          container.replaceChildren();
          idApi.renderButton(container, GOOGLE_SIGN_IN_BUTTON_OPTIONS);
          setGisButtonRendered(true);
          setGisFallbackVisible(false);
          return;
        }

        setGisButtonRendered(false);
        setGisFallbackVisible(true);
      } catch {
        if (cancelled) {
          return;
        }
        setGisButtonRendered(false);
        setGisFallbackVisible(true);
        setErrorMessage("Google Sign-In could not be loaded. Please try again.");
        setBusy(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [configured, ensureGoogleInitialized, trimmedClientId, view]);

  const handleGoogleSignIn = useCallback(async () => {
    setErrorMessage(null);
    if (!trimmedClientId) {
      setErrorMessage("Google Sign-In is not configured in this preview build.");
      return;
    }

    setBusy(true);
    try {
      await loadGoogleIdentityScript();
      const idApi = (window as WindowWithGoogle).google?.accounts?.id;
      if (!idApi) {
        throw new Error("Google Sign-In unavailable");
      }

      ensureGoogleInitialized(idApi, trimmedClientId);

      const container = googleButtonRef.current;
      if (typeof idApi.renderButton === "function" && container !== null) {
        container.replaceChildren();
        idApi.renderButton(container, GOOGLE_SIGN_IN_BUTTON_OPTIONS);
        setGisButtonRendered(true);
        setGisFallbackVisible(false);
        setBusy(false);
        return;
      }

      promptGoogleSignIn(idApi, (message) => {
        setErrorMessage(message);
        setBusy(false);
      });
    } catch {
      setErrorMessage("Google Sign-In could not be started. Please try again.");
      setBusy(false);
    }
  }, [ensureGoogleInitialized, trimmedClientId]);

  const handleOnboardingSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setErrorMessage(null);
      let patch: UpdateMeRequest;
      try {
        patch = buildOnboardingPatch(adultAttested, alphaPolicyVersion);
      } catch (error) {
        setErrorMessage(
          error instanceof Error ? error.message : "Please confirm you are 18+ to continue.",
        );
        return;
      }

      setBusy(true);
      try {
        const updated = await apiClient.updateMe(patch);
        setUser(updated);
      } catch (error) {
        setErrorMessage(toSafeErrorMessage(error));
      } finally {
        setBusy(false);
      }
    },
    [adultAttested, alphaPolicyVersion, apiClient],
  );

  const handleThemeChange = useCallback(
    async (theme: ThemePreference) => {
      if (!user) {
        return;
      }
      setErrorMessage(null);
      setBusy(true);
      try {
        const updated = await apiClient.updateMe({
          preferences: {
            ...user.preferences,
            theme,
          },
        });
        setUser(updated);
      } catch (error) {
        setErrorMessage(toSafeErrorMessage(error));
      } finally {
        setBusy(false);
      }
    },
    [apiClient, user],
  );

  const handleSignOut = useCallback(async () => {
    setErrorMessage(null);
    if (onBeforeLogout) {
      const allowed = await onBeforeLogout();
      if (!allowed) {
        return;
      }
    }
    setBusy(true);
    try {
      await apiClient.logout();
      setUser(null);
      setStatus("signed_out");
      setAdultAttested(false);
    } catch (error) {
      setErrorMessage(toSafeErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }, [apiClient, onBeforeLogout]);

  useEffect(() => {
    onAuthStateChange?.(view, user);
  }, [onAuthStateChange, user, view]);

  if (view === "loading") {
    return (
      <section aria-label="Account session" aria-live="polite" style={cardStyle}>
        <p style={{ margin: 0 }}>Checking your session…</p>
      </section>
    );
  }

  if (view === "signed_out") {
    return (
      <section aria-label="Sign in to Lector" style={cardStyle}>
        <h2 style={{ margin: "0 0 0.5rem", fontSize: "1.2rem" }}>Sign in</h2>
        <p style={{ margin: "0 0 1rem", color: "#3f3f46", lineHeight: 1.5 }}>
          Use your Google account to access Lector.
        </p>

        {configured && (
          <div
            ref={googleButtonRef}
            data-testid="google-signin-button-container"
            style={{ minHeight: gisButtonRendered && !gisFallbackVisible ? 40 : 0 }}
          />
        )}

        {(!configured || !gisButtonRendered || gisFallbackVisible) && (
          <button
            type="button"
            onClick={() => void handleGoogleSignIn()}
            disabled={busy || !configured}
            style={{
              ...primaryButtonStyle,
              opacity: busy || !configured ? 0.65 : 1,
              cursor: busy || !configured ? "not-allowed" : "pointer",
            }}
          >
            Sign in with Google
          </button>
        )}

        {!configured && (
          <p style={noteStyle}>Google Sign-In is not configured in this preview environment yet.</p>
        )}

        <p style={noteStyle}>
          <strong>India-first non-commercial alpha:</strong> Lector is currently available for adult
          (18+) readers in India during our non-commercial preview.
        </p>
        <p style={noteStyle}>
          Connecting Google Drive is optional and can be skipped — you can link it later when cloud
          sync is enabled.
        </p>

        {errorMessage !== null && (
          <div role="alert" style={errorBoxStyle}>
            {errorMessage}
          </div>
        )}
      </section>
    );
  }

  if (view === "onboarding" && user !== null) {
    return (
      <section aria-label="Alpha eligibility onboarding" style={cardStyle}>
        <h2 style={{ margin: "0 0 0.5rem", fontSize: "1.2rem" }}>Before you start</h2>
        <p style={{ margin: "0 0 1rem", color: "#3f3f46", lineHeight: 1.5 }}>
          Lector is an India-first, non-commercial alpha for readers aged 18+.
        </p>

        <form onSubmit={(event) => void handleOnboardingSubmit(event)}>
          <label
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: "0.6rem",
              lineHeight: 1.45,
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={adultAttested}
              onChange={(event) => setAdultAttested(event.target.checked)}
              style={{ marginTop: "0.2rem" }}
            />
            <span>
              I confirm that I am 18+ years old and accept the Lector alpha policy (version{" "}
              <code>{alphaPolicyVersion}</code>).
            </span>
          </label>

          <p style={noteStyle}>Google Drive connection is optional and can be skipped for now.</p>

          <div style={{ display: "flex", gap: "0.75rem", marginTop: "1.1rem", flexWrap: "wrap" }}>
            <button
              type="submit"
              disabled={busy || !adultAttested}
              style={{
                ...primaryButtonStyle,
                opacity: busy || !adultAttested ? 0.65 : 1,
                cursor: busy || !adultAttested ? "not-allowed" : "pointer",
              }}
            >
              Continue
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              disabled={busy}
              style={secondaryButtonStyle}
            >
              Sign out
            </button>
          </div>
        </form>

        {errorMessage !== null && (
          <div role="alert" style={errorBoxStyle}>
            {errorMessage}
          </div>
        )}
      </section>
    );
  }

  const displayName = user?.displayName ?? "Reader";
  const currentTheme: ThemePreference = user?.preferences.theme ?? "system";

  return (
    <section aria-label="Account settings" style={cardStyle}>
      <h2 style={{ margin: "0 0 0.25rem", fontSize: "1.2rem" }}>Welcome, {displayName}</h2>
      <p style={{ margin: "0 0 1rem", color: "#52525b", fontSize: "0.95rem" }}>
        Your Lector account is ready.
      </p>

      <div style={{ marginBottom: "1rem" }}>
        <label
          htmlFor="lector-theme-preference"
          style={{ display: "block", fontWeight: 600, fontSize: "0.9rem", marginBottom: "0.35rem" }}
        >
          Theme preference
        </label>
        <select
          id="lector-theme-preference"
          value={currentTheme}
          disabled={busy}
          onChange={(event) => void handleThemeChange(event.target.value as ThemePreference)}
          style={{
            padding: "0.5rem 0.75rem",
            borderRadius: 8,
            border: "1px solid #a1a1aa",
            fontSize: "0.95rem",
            backgroundColor: "#ffffff",
            color: "#18181b",
          }}
        >
          <option value="system">System</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </div>

      <p style={noteStyle}>
        Google Drive connection is optional and can be skipped — you can add it later.
      </p>

      <div style={{ marginTop: "1.1rem" }}>
        <button
          type="button"
          onClick={() => void handleSignOut()}
          disabled={busy}
          style={secondaryButtonStyle}
        >
          Sign out
        </button>
      </div>

      {errorMessage !== null && (
        <div role="alert" style={errorBoxStyle}>
          {errorMessage}
        </div>
      )}
    </section>
  );
}
