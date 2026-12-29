import { DesktopHandoffEnvelopeSchema, type UserProfile } from "@lector/contracts";
import { Loader2, MonitorSmartphone, ShieldAlert } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { getWebEnv } from "../env.js";
import { defaultGetCookie, extractErrorEnvelope, normalizeBaseUrl } from "../lib/http.js";
import { AuthPanel, type AuthView } from "./AuthPanel.js";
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
      error: "This desktop sign-in link does not specify a valid local callback address.",
    };
  }

  if (state.length < 16 || state.length > 512) {
    return {
      ok: false,
      error: "This desktop sign-in link is missing a valid security state parameter.",
    };
  }

  if (
    codeChallenge.length < 43 ||
    codeChallenge.length > 128 ||
    !BASE64URL_REGEX.test(codeChallenge)
  ) {
    return {
      ok: false,
      error: "This desktop sign-in link is missing a valid PKCE code challenge.",
    };
  }

  if (codeChallengeMethod !== "S256") {
    return {
      ok: false,
      error: "This desktop sign-in link must use the S256 PKCE challenge method.",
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
      "Could not connect Lector Desktop. Please try again.",
    );
    throw new Error(info.message);
  }

  const parsed = DesktopHandoffEnvelopeSchema.safeParse(body);
  if (!parsed.success) {
    throw new Error("Received an invalid response while connecting Lector Desktop.");
  }

  const { redirectUrl } = parsed.data.data;
  if (!isMatchingLoopbackRedirectUrl(redirectUrl, options.params.redirectUri)) {
    throw new Error("Desktop redirect address did not match the requested local callback.");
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
            : "Could not connect Lector Desktop. Please try again.";
        setErrorMessage(message);
        setSubmitting(false);
      });
  }, [effectiveApiBaseUrl, fetchFn, getCookie, onRedirect, parsed, submitting]);

  return (
    <div className="flex min-h-[var(--app-viewport-h,100dvh)] w-full flex-col bg-[var(--background)] px-5 py-8 font-sans text-[var(--foreground)] sm:px-8">
      <header className="mx-auto flex w-full max-w-[960px] items-center justify-between">
        <a
          href="/"
          className="font-display text-[1.5rem] leading-none tracking-[-0.02em] text-[var(--ns-accent)] no-underline"
        >
          Lector
        </a>
      </header>

      <main className="mx-auto flex w-full max-w-[460px] flex-1 flex-col items-center justify-center py-10">
        {!parsed.ok ? (
          <section
            aria-label="Invalid desktop sign-in link"
            className="box-border w-full rounded-[20px] border border-[var(--border)] bg-[var(--card)] p-7 text-center shadow-sm"
          >
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--destructive-soft)] text-[var(--destructive)]">
              <ShieldAlert className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="m-0 font-display text-[1.75rem] font-normal leading-tight tracking-[-0.02em] text-[var(--foreground)]">
              Invalid desktop sign-in link
            </h1>
            <p className="mt-3 mb-6 text-[0.9rem] leading-relaxed text-[var(--muted-foreground)]">
              {parsed.error} Please start sign-in again from Lector Desktop.
            </p>
            <a
              href="/"
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--background)] px-5 py-2.5 text-[0.875rem] font-medium text-[var(--foreground)] no-underline transition-colors hover:bg-[var(--muted)]"
            >
              Back to Lector
            </a>
          </section>
        ) : authView === "ready" && user !== null ? (
          <section
            aria-label="Connect Lector Desktop"
            className="box-border w-full rounded-[20px] border border-[var(--border)] bg-[var(--card)] p-7 text-center shadow-sm"
          >
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--muted)] text-[var(--ns-accent)]">
              <MonitorSmartphone className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1 className="m-0 font-display text-[1.75rem] font-normal leading-tight tracking-[-0.02em] text-[var(--foreground)]">
              Connect Lector Desktop?
            </h1>
            <p className="mt-3 mb-5 text-[0.9rem] leading-relaxed text-[var(--muted-foreground)]">
              Continue to sign in to Lector Desktop on this computer with your account.
            </p>

            <div className="mb-6 rounded-xl border border-[var(--border)] bg-[var(--background)] px-4 py-3 text-left">
              {user.displayName && (
                <p className="m-0 text-[0.9375rem] font-medium text-[var(--foreground)]">
                  {user.displayName}
                </p>
              )}
              {user.email && (
                <p className="m-0 mt-0.5 text-[0.8125rem] text-[var(--muted-foreground)]">
                  {user.email}
                </p>
              )}
            </div>

            {errorMessage !== null && (
              <div
                role="alert"
                className="mb-5 rounded-xl border border-[var(--destructive)]/25 bg-[var(--destructive-soft)] px-3.5 py-2.5 text-left text-[0.8125rem] leading-snug text-[var(--destructive)]"
              >
                {errorMessage}
              </div>
            )}

            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                onClick={handleContinue}
                disabled={submitting}
                aria-busy={submitting || undefined}
                className="inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border-0 bg-[var(--ns-accent)] px-5 py-2.5 text-[0.9rem] font-medium text-white transition-opacity hover:opacity-95 disabled:cursor-wait disabled:opacity-80"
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
                className="inline-flex min-h-11 w-full cursor-pointer items-center justify-center rounded-xl border border-[var(--border)] bg-transparent px-5 py-2.5 text-[0.875rem] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] disabled:opacity-60"
              >
                Cancel
              </button>
            </div>
          </section>
        ) : (
          <section
            aria-label="Sign in to connect Lector Desktop"
            className="box-border w-full rounded-[20px] border border-[var(--border)] bg-[var(--card)] p-7 shadow-sm"
          >
            <div className="mb-5 text-center">
              <h1 className="m-0 font-display text-[1.5rem] font-normal leading-tight tracking-[-0.02em] text-[var(--foreground)]">
                Sign in to connect Lector Desktop
              </h1>
              <p className="mt-2 mb-0 text-[0.85rem] leading-relaxed text-[var(--muted-foreground)]">
                Sign in with your Lector account first, then confirm linking your desktop app.
              </p>
            </div>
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
          </section>
        )}
      </main>
    </div>
  );
}
