import { DesktopHandoffEnvelopeSchema, type UserProfile } from "@lector/contracts";
import { Loader2, MonitorSmartphone, ShieldAlert } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { getWebEnv } from "../env.js";
import { defaultGetCookie, extractErrorEnvelope, normalizeBaseUrl } from "../lib/http.js";
import { AuthPanel, type AuthView } from "./AuthPanel.js";
import { ReadingVideoPanel } from "./ReadingVideoPanel.js";
import { type AuthApiClient, CSRF_HEADER_NAME, resolveCsrfTokenFromCookies } from "./api-client.js";

const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;

export interface DesktopHandoffParams {
  readonly redirectUri: string;
  readonly state: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: "S256";
}

export type ParseDesktopHandoffParamsResult =
  | { readonly ok: true; readonly params: DesktopHandoffParams }
  | { readonly ok: false; readonly error: string };

function parseStrictLoopbackUrl(value: string): URL | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  if (url.protocol !== "http:") {
    return null;
  }

  if (url.hostname !== "127.0.0.1" && url.hostname !== "[::1]") {
    return null;
  }

  if (!url.port) {
    return null;
  }

  const portNum = Number(url.port);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    return null;
  }

  if (url.username !== "" || url.password !== "" || url.hash !== "") {
    return null;
  }

  return url;
}

/**
 * Strictly validate `/desktop-auth` query parameters for the loopback PKCE handoff flow.
 * Fails closed on any missing, malformed, non-loopback, or non-S256 parameter.
 */
export function parseDesktopHandoffParams(search: string): ParseDesktopHandoffParamsResult {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const redirectUri = params.get("redirect_uri") ?? "";
  const state = params.get("state") ?? "";
  const codeChallenge = params.get("code_challenge") ?? "";
  const codeChallengeMethod = params.get("code_challenge_method") ?? "";

  if (!redirectUri || parseStrictLoopbackUrl(redirectUri) === null) {
    return {
      ok: false,
      error: "This desktop sign-in link looks incomplete or invalid.",
    };
  }

  if (state.length < 16 || state.length > 512) {
    return {
      ok: false,
      error: "This desktop sign-in link is missing required safety info.",
    };
  }

  if (
    codeChallenge.length < 43 ||
    codeChallenge.length > 128 ||
    !BASE64URL_REGEX.test(codeChallenge)
  ) {
    return {
      ok: false,
      error: "This desktop sign-in link is missing required verification info.",
    };
  }

  if (codeChallengeMethod !== "S256") {
    return {
      ok: false,
      error: "This desktop sign-in link isn't supported by this version of Lector.",
    };
  }

  return {
    ok: true,
    params: {
      redirectUri,
      state,
      codeChallenge,
      codeChallengeMethod: "S256",
    },
  };
}

/**
 * Verify that the API-returned redirectUrl is strictly loopback and matches the requested
 * origin and pathname before navigating the browser.
 */
export function isMatchingLoopbackRedirectUrl(
  candidate: string,
  expectedRedirectUri: string,
): boolean {
  const candidateUrl = parseStrictLoopbackUrl(candidate);
  const expectedUrl = parseStrictLoopbackUrl(expectedRedirectUri);
  if (candidateUrl === null || expectedUrl === null) {
    return false;
  }
  return (
    candidateUrl.origin === expectedUrl.origin && candidateUrl.pathname === expectedUrl.pathname
  );
}

export interface RequestDesktopHandoffOptions {
  readonly apiBaseUrl: string;
  readonly params: DesktopHandoffParams;
  readonly fetchFn?: typeof fetch;
  readonly getCookie?: (name: string) => string | undefined;
}

export async function requestDesktopHandoff(
  options: RequestDesktopHandoffOptions,
): Promise<string> {
  const baseUrl = normalizeBaseUrl(options.apiBaseUrl);
  const fetchImpl = options.fetchFn ?? fetch;
  const readCookie = options.getCookie ?? defaultGetCookie;
  const csrfToken = resolveCsrfTokenFromCookies(readCookie);

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (csrfToken !== undefined) {
    headers[CSRF_HEADER_NAME] = csrfToken;
  }

  const response = await fetchImpl(`${baseUrl}/auth/desktop/handoff`, {
    method: "POST",
    credentials: "include",
    headers,
    body: JSON.stringify({
      redirectUri: options.params.redirectUri,
      state: options.params.state,
      codeChallenge: options.params.codeChallenge,
      codeChallengeMethod: "S256",
    }),
  });

  const text = await response.text();
  let body: unknown = null;
  if (text.trim().length > 0) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = null;
    }
  }

  if (!response.ok) {
    const info = extractErrorEnvelope(
      response.status,
      body,
      "Couldn't connect Lector Desktop. Please try again.",
    );
    throw new Error(info.message);
  }

  const parsed = DesktopHandoffEnvelopeSchema.safeParse(body);
  if (!parsed.success) {
    throw new Error("Couldn't finish connecting Lector Desktop. Please try again.");
  }

  const { redirectUrl } = parsed.data.data;
  if (!isMatchingLoopbackRedirectUrl(redirectUrl, options.params.redirectUri)) {
    throw new Error(
      "We couldn't safely redirect back to Lector Desktop. Please start sign-in again from the app.",
    );
  }

  return redirectUrl;
}

export interface DesktopAuthHandoffPageProps {
  readonly search?: string;
  readonly apiBaseUrl?: string;
  readonly googleClientId?: string;
  readonly authClient?: AuthApiClient;
  readonly authView?: AuthView;
  readonly user?: UserProfile | null;
  readonly autoLoadSession?: boolean;
  readonly onAuthStateChange?: (view: AuthView, user: UserProfile | null) => void;
  readonly onCancel?: () => void;
  readonly onRedirect?: (redirectUrl: string) => void;
  readonly fetchFn?: typeof fetch;
  readonly getCookie?: (name: string) => string | undefined;
}

export function DesktopAuthHandoffPage({
  search,
  apiBaseUrl,
  googleClientId,
  authClient,
  authView = "signed_out",
  user = null,
  autoLoadSession = true,
  onAuthStateChange,
  onCancel,
  onRedirect,
  fetchFn,
  getCookie,
}: DesktopAuthHandoffPageProps) {
  const effectiveSearch =
    search !== undefined ? search : typeof window !== "undefined" ? window.location.search : "";
  const effectiveApiBaseUrl = apiBaseUrl ?? getWebEnv().apiBaseUrl;
  const effectiveGoogleClientId = googleClientId ?? getWebEnv().googleClientId;

  const parsed = useMemo(() => parseDesktopHandoffParams(effectiveSearch), [effectiveSearch]);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleCancel = useCallback(() => {
    if (onCancel) {
      onCancel();
      return;
    }
    if (typeof window !== "undefined") {
      window.location.assign("/");
    }
  }, [onCancel]);

  const handleContinue = useCallback(() => {
    if (!parsed.ok || submitting) {
      return;
    }
    setSubmitting(true);
    setErrorMessage(null);
    void requestDesktopHandoff({
      apiBaseUrl: effectiveApiBaseUrl,
      params: parsed.params,
      ...(fetchFn !== undefined ? { fetchFn } : {}),
      ...(getCookie !== undefined ? { getCookie } : {}),
    })
      .then((redirectUrl) => {
        if (onRedirect) {
          onRedirect(redirectUrl);
          return;
        }
        if (typeof window !== "undefined") {
          window.location.assign(redirectUrl);
        }
      })
      .catch((error: unknown) => {
        const message =
          error instanceof Error && error.message.trim().length > 0
            ? error.message
            : "Couldn't connect Lector Desktop. Please try again.";
        setErrorMessage(message);
        setSubmitting(false);
      });
  }, [effectiveApiBaseUrl, fetchFn, getCookie, onRedirect, parsed, submitting]);

  return (
    <div className="lector-split-shell grid min-h-[var(--app-viewport-h,100dvh)] w-full grid-cols-1 lg:grid-cols-2">
      <main className="relative box-border flex min-h-[var(--app-viewport-h,100dvh)] w-full flex-col px-4 py-5 sm:px-10 sm:py-8">
        <header className="lector-split-wordmark">
          <a href="/" className="no-underline">
            <h1>Lector</h1>
          </a>
        </header>

        <div className="flex flex-1 flex-col items-center justify-center py-6 sm:py-10 lg:py-8">
          {!parsed.ok ? (
            <section
              aria-label="Invalid desktop sign-in link"
              className="flex w-full max-w-[392px] flex-col items-center text-center"
            >
              <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--destructive-soft)] text-[var(--destructive)]">
                <ShieldAlert className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
              </div>
              <span className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-[var(--destructive-soft)] px-3 py-1 font-sans text-[0.75rem] font-medium text-[var(--destructive)]">
                Invalid link
              </span>
              <h2 className="m-0 font-display text-[1.625rem] font-normal leading-[1.15] tracking-[-0.02em] text-[var(--foreground)] sm:text-[2rem]">
                Invalid desktop sign-in link
              </h2>
              <p className="mt-3 mb-7 max-w-[34ch] font-sans text-[0.9rem] leading-relaxed text-[var(--muted-foreground)]">
                {parsed.error} Please start sign-in again from Lector Desktop.
              </p>
              <a
                href="/"
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--background)] px-5 py-2.5 font-sans text-[0.875rem] font-medium text-[var(--foreground)] no-underline transition-colors hover:bg-[var(--muted)]"
              >
                Back to Lector
              </a>
            </section>
          ) : authView === "ready" && user !== null ? (
            <section
              aria-label="Connect Lector Desktop"
              className="flex w-full max-w-[392px] flex-col items-center text-center"
            >
              <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--sidebar-active)] text-[var(--ns-accent)]">
                <MonitorSmartphone className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
              </div>
              <span className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-[var(--sidebar-active)] px-3 py-1 font-sans text-[0.75rem] font-medium text-[var(--sidebar-active-fg)]">
                Lector Desktop
              </span>
              <h2 className="m-0 font-display text-[1.625rem] font-normal leading-[1.15] tracking-[-0.02em] text-[var(--foreground)] sm:text-[2rem]">
                Connect Lector Desktop?
              </h2>
              <p className="mt-3 mb-6 max-w-[34ch] font-sans text-[0.9rem] leading-relaxed text-[var(--muted-foreground)]">
                Sign in to Lector Desktop on this computer using your current account.
              </p>

              <div className="mb-6 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] px-4 py-3 text-left">
                {user.displayName && (
                  <p className="m-0 font-sans text-[0.9375rem] font-medium text-[var(--foreground)]">
                    {user.displayName}
                  </p>
                )}
                {user.email && (
                  <p className="m-0 mt-0.5 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
                    {user.email}
                  </p>
                )}
              </div>

              {errorMessage !== null && (
                <div
                  role="alert"
                  className="mb-5 w-full rounded-xl border border-[var(--destructive)]/25 bg-[var(--destructive-soft)] px-3.5 py-2.5 text-left font-sans text-[0.8125rem] leading-snug text-[var(--destructive)]"
                >
                  {errorMessage}
                </div>
              )}

              <div className="flex w-full flex-col gap-2.5">
                <button
                  type="button"
                  onClick={handleContinue}
                  disabled={submitting}
                  aria-busy={submitting || undefined}
                  className="inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border-0 bg-[var(--ns-accent)] px-5 py-2.5 font-sans text-[0.9rem] font-medium text-white transition-opacity hover:opacity-95 disabled:cursor-wait disabled:opacity-80"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Connecting…</span>
                    </>
                  ) : (
                    <span>Continue to Lector Desktop</span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleCancel}
                  disabled={submitting}
                  className="inline-flex min-h-11 w-full cursor-pointer items-center justify-center rounded-xl border border-[var(--border)] bg-transparent px-5 py-2.5 font-sans text-[0.875rem] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] disabled:opacity-60"
                >
                  Cancel
                </button>
              </div>
            </section>
          ) : (
            <section
              aria-label="Sign in to connect Lector Desktop"
              className="flex w-full max-w-[392px] flex-col items-center text-center"
            >
              <span className="mb-4 inline-flex items-center gap-1.5 rounded-full bg-[var(--sidebar-active)] px-3 py-1 font-sans text-[0.75rem] font-medium text-[var(--sidebar-active-fg)]">
                <MonitorSmartphone className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                Lector Desktop sign-in
              </span>
              <h2 className="m-0 font-display text-[1.625rem] font-normal leading-[1.15] tracking-[-0.02em] text-[var(--foreground)] sm:text-[2rem]">
                Sign in to connect Lector Desktop
              </h2>
              <p className="mt-3 mb-7 max-w-[34ch] font-sans text-[0.9rem] leading-relaxed text-[var(--muted-foreground)]">
                Continue with Google in this browser first. Right after, you&apos;ll confirm linking
                your desktop app.
              </p>
              <div className="w-full">
                <AuthPanel
                  key="desktop-auth-panel"
                  autoLoadSession={autoLoadSession}
                  embedded
                  hideWhenReady
                  {...(authClient !== undefined ? { client: authClient } : {})}
                  {...(effectiveGoogleClientId !== undefined
                    ? { googleClientId: effectiveGoogleClientId }
                    : {})}
                  {...(onAuthStateChange !== undefined ? { onAuthStateChange } : {})}
                />
              </div>
            </section>
          )}
        </div>
      </main>
      <aside
        aria-hidden="true"
        className="hidden box-border lg:block lg:h-[var(--app-viewport-h,100dvh)] lg:p-4 lg:pl-0"
      >
        <ReadingVideoPanel />
      </aside>
    </div>
  );
}
