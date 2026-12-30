import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export type ExternalBrowserOpener = (url: string) => Promise<void> | void;

export interface LoopbackOAuthOptions {
  expectedState: string;
  timeoutMs?: number;
  callbackPath?: string;
}

export interface LoopbackOAuthCallback {
  code: string;
  state: string;
}

export interface LoopbackOAuthServer {
  redirectUri: string;
  waitForCallback: Promise<LoopbackOAuthCallback>;
  close: () => Promise<void>;
}

const DEFAULT_CALLBACK_PATH = "/oauth/callback";
const DEFAULT_TIMEOUT_MS = 120_000;

function statesMatch(actual: string, expected: string): boolean {
  const actualBuf = Buffer.from(actual, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (actualBuf.byteLength !== expectedBuf.byteLength) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}

type PageVariant = "success" | "error" | "not_found";

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderStatusIcon(variant: PageVariant): string {
  if (variant === "success") {
    return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`;
  }
  if (variant === "not_found") {
    return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>`;
  }
  return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 9v4"/><path d="M12 17h.01"/><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/></svg>`;
}

interface RenderHtmlPageOptions {
  readonly variant?: PageVariant;
  readonly heading?: string;
  readonly accentWord?: string;
  readonly hint?: string;
  readonly pageTitle?: string;
}

function renderHtmlPage(
  title: string,
  message: string,
  options: RenderHtmlPageOptions = {},
): string {
  const variant = options.variant ?? "error";
  const safePageTitle = escapeHtml(options.pageTitle ?? title);
  const safeHeading = escapeHtml(options.heading ?? title);
  const safeAccentWord = options.accentWord ? escapeHtml(options.accentWord) : null;
  const safeMessage = escapeHtml(message);
  const safeHint = options.hint ? escapeHtml(options.hint) : null;
  const dotStates =
    variant === "success"
      ? ["dot active", "dot active", "dot active"]
      : ["dot error", "dot", "dot"];

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${safePageTitle} — Lector</title>
    <style>
      :root {
        --background: #ffffff;
        --foreground: #182235;
        --muted-foreground: #526074;
        --footnote: #64748b;
        --ns-accent: #395fa2;
        --sidebar-active: #e9eef6;
        --surface-soft: #f6f7f9;
        --dot-inactive: rgba(24, 34, 53, 0.14);
        --success: #166534;
        --success-soft: rgba(22, 101, 52, 0.1);
        --destructive: #b42318;
        --destructive-soft: rgba(180, 35, 24, 0.1);
        --font-display: "EB Garamond", "Iowan Old Style", "Palatino Linotype", "Book Antiqua", Georgia, "Times New Roman", serif;
        --font-sans: "Geist Sans", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --background: #0b101b;
          --foreground: #f1f5f9;
          --muted-foreground: #94a3b8;
          --footnote: #94a3b8;
          --ns-accent: #7aa0e0;
          --sidebar-active: #1a2538;
          --surface-soft: #111827;
          --dot-inactive: rgba(241, 245, 249, 0.18);
          --success: #4ade80;
          --success-soft: rgba(74, 222, 128, 0.14);
          --destructive: #f87171;
          --destructive-soft: rgba(248, 113, 113, 0.16);
        }
      }
      *, *::before, *::after { box-sizing: border-box; }
      html, body {
        margin: 0;
        min-height: 100%;
        background-color: var(--background);
        color: var(--foreground);
        font-family: var(--font-sans);
        -webkit-font-smoothing: antialiased;
        text-rendering: optimizeLegibility;
      }
      body {
        display: flex;
        flex-direction: column;
        min-height: 100dvh;
        padding: 24px 24px 28px;
      }
      @media (min-width: 640px) {
        body { padding: 32px 40px 36px; }
      }
      header {
        display: flex;
        align-items: center;
      }
      .wordmark {
        margin: 0;
        font-family: var(--font-display);
        font-size: 1.75rem;
        font-weight: 500;
        letter-spacing: 0.015em;
        line-height: 1;
        color: var(--ns-accent);
      }
      main {
        flex: 1;
        width: 100%;
        max-width: 440px;
        margin: 0 auto;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        text-align: center;
        padding: 32px 0 10vh;
        animation: lector-reveal 360ms cubic-bezier(0.22, 1, 0.36, 1) both;
      }
      .status-mark {
        width: 44px;
        height: 44px;
        border-radius: 9999px;
        margin-bottom: 24px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      .status-mark.success {
        background-color: var(--success-soft);
        color: var(--success);
      }
      .status-mark.error {
        background-color: var(--destructive-soft);
        color: var(--destructive);
      }
      .status-mark.not_found {
        background-color: var(--sidebar-active);
        color: var(--ns-accent);
      }
      h1 {
        margin: 0;
        font-family: var(--font-display);
        font-size: clamp(2.25rem, 4.2vw, 3.125rem);
        font-weight: 400;
        line-height: 1.08;
        letter-spacing: -0.02em;
        color: var(--foreground);
      }
      h1 em {
        font-style: italic;
        color: var(--ns-accent);
      }
      p.lead {
        margin: 14px 0 0;
        max-width: 34ch;
        font-family: var(--font-sans);
        font-size: 0.9375rem;
        line-height: 1.6;
        color: var(--muted-foreground);
      }
      .dots {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        margin-top: 28px;
      }
      .dot {
        width: 6px;
        height: 6px;
        border-radius: 9999px;
        background-color: var(--dot-inactive);
      }
      .dot.active {
        background-color: var(--ns-accent);
      }
      .dot.error {
        background-color: var(--destructive);
        opacity: 0.65;
      }
      footer {
        display: flex;
        justify-content: center;
        text-align: center;
      }
      p.hint {
        margin: 0;
        max-width: 36ch;
        font-family: var(--font-sans);
        font-size: 0.78125rem;
        line-height: 1.55;
        color: var(--footnote);
      }
      @keyframes lector-reveal {
        from { opacity: 0; transform: translateY(6px); }
        to { opacity: 1; transform: translateY(0); }
      }
      @media (prefers-reduced-motion: reduce) {
        main { animation: none; }
      }
    </style>
  </head>
  <body>
    <header>
      <div class="wordmark">Lector</div>
    </header>
    <main role="main">
      <div class="status-mark ${variant}">${renderStatusIcon(variant)}</div>
      <h1>${safeHeading}${safeAccentWord ? ` <em>${safeAccentWord}</em>` : ""}</h1>
      <p class="lead">${safeMessage}</p>
      <div class="dots" aria-hidden="true">
        <span class="${dotStates[0]}"></span>
        <span class="${dotStates[1]}"></span>
        <span class="${dotStates[2]}"></span>
      </div>
    </main>
    ${safeHint ? `<footer><p class="hint">${safeHint}</p></footer>` : ""}
  </body>
</html>`;
}

export async function startLoopbackOAuthServer(
  options: LoopbackOAuthOptions,
): Promise<LoopbackOAuthServer> {
  const { expectedState, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  const callbackPath = options.callbackPath ?? DEFAULT_CALLBACK_PATH;

  if (typeof expectedState !== "string" || expectedState.length === 0) {
    throw new Error("expectedState must be a non-empty string");
  }
  if (!callbackPath.startsWith("/")) {
    throw new Error("callbackPath must start with '/'");
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new Error("timeoutMs must be a positive integer");
  }

  let settled = false;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let resolveCallback!: (value: LoopbackOAuthCallback) => void;
  let rejectCallback!: (reason: Error) => void;

  const waitForCallback = new Promise<LoopbackOAuthCallback>((resolve, reject) => {
    resolveCallback = resolve;
    rejectCallback = reject;
  });

  const server = createServer((req, res) => {
    const requestUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method !== "GET" || requestUrl.pathname !== callbackPath) {
      res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
      res.end(
        renderHtmlPage("Page not found", "This sign-in callback path is not valid.", {
          variant: "not_found",
          heading: "Page not",
          accentWord: "found",
          hint: "Close this tab and try signing in again from Lector Desktop.",
        }),
      );
      return;
    }

    if (settled) {
      res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
      res.end(
        renderHtmlPage(
          "Link already used",
          "This sign-in callback has already been completed or expired.",
          {
            variant: "error",
            heading: "Link already",
            accentWord: "used",
            hint: "Return to Lector Desktop and start a new sign-in if needed.",
          },
        ),
      );
      return;
    }

    const state = requestUrl.searchParams.get("state");
    if (!state || !statesMatch(state, expectedState)) {
      res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
      res.end(
        renderHtmlPage(
          "Verification failed",
          "The security state parameter did not match this sign-in session.",
          {
            variant: "error",
            heading: "Verification",
            accentWord: "failed",
            hint: "Close this tab and try signing in again from Lector Desktop.",
          },
        ),
      );
      settleError(new Error("OAuth callback rejected: invalid or missing state"));
      return;
    }

    const oauthError = requestUrl.searchParams.get("error");
    if (oauthError) {
      res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
      res.end(
        renderHtmlPage("Sign-in cancelled", "Access was denied or could not be completed.", {
          variant: "error",
          heading: "Sign-in",
          accentWord: "cancelled",
          hint: "Return to Lector Desktop whenever you're ready to try again.",
        }),
      );
      settleError(new Error(`OAuth callback returned error: ${oauthError}`));
      return;
    }

    const code = requestUrl.searchParams.get("code");
    if (!code) {
      res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
      res.end(
        renderHtmlPage(
          "Missing authorization code",
          "The sign-in response did not include a verification code.",
          {
            variant: "error",
            heading: "Missing authorization",
            accentWord: "code",
            hint: "Close this tab and try signing in again from Lector Desktop.",
          },
        ),
      );
      settleError(new Error("OAuth callback rejected: missing authorization code"));
      return;
    }

    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(
      renderHtmlPage(
        "Sign-in Complete",
        "Your account is connected to Lector Desktop and your library is ready.",
        {
          variant: "success",
          heading: "Sign-in",
          accentWord: "complete",
          hint: "You can safely close this browser tab and return to Lector Desktop.",
        },
      ),
    );
    settleSuccess({ code, state });
  });

  function clearTimer(): void {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  }

  function closeServer(): Promise<void> {
    clearTimer();
    if (closed) {
      return Promise.resolve();
    }
    closed = true;
    return new Promise((resolve) => {
      server.close(() => {
        resolve();
      });
      server.closeAllConnections?.();
    });
  }

  function settleSuccess(value: LoopbackOAuthCallback): void {
    if (settled) {
      return;
    }
    settled = true;
    clearTimer();
    resolveCallback(value);
    void closeServer();
  }

  function settleError(error: Error): void {
    if (settled) {
      return;
    }
    settled = true;
    clearTimer();
    rejectCallback(error);
    void closeServer();
  }

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      reject(err);
    };
    server.once("error", onError);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", onError);
      resolve();
    });
  });

  const address = server.address() as AddressInfo | null;
  if (!address || typeof address === "string") {
    await closeServer();
    throw new Error("Failed to bind loopback OAuth server");
  }

  timer = setTimeout(() => {
    settleError(new Error(`OAuth loopback callback timeout after ${timeoutMs}ms`));
  }, timeoutMs);
  timer.unref?.();

  return {
    redirectUri: `http://127.0.0.1:${address.port}${callbackPath}`,
    waitForCallback,
    async close(): Promise<void> {
      settleError(new Error("OAuth loopback server closed"));
      await closeServer();
    },
  };
}
