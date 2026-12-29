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
    return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`;
  }
  if (variant === "not_found") {
    return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>`;
  }
  return `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 9 0 4"/><path d="M12 17h.01"/><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/></svg>`;
}

function renderHtmlPage(
  title: string,
  message: string,
  options: {
    readonly variant?: PageVariant;
    readonly pill?: string;
    readonly hint?: string;
  } = {},
): string {
  const variant = options.variant ?? "error";
  const safeTitle = escapeHtml(title);
  const safeMessage = escapeHtml(message);
  const safePill = options.pill ? escapeHtml(options.pill) : null;
  const safeHint = options.hint ? escapeHtml(options.hint) : null;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${safeTitle} — Lector</title>
    <style>
      :root {
        --bg: #f6f7f9;
        --card: #ffffff;
        --fg: #182235;
        --muted: #526074;
        --border: rgba(24, 34, 53, 0.09);
        --accent: #395fa2;
        --success: #166534;
        --success-soft: rgba(22, 101, 52, 0.1);
        --error: #b42318;
        --error-soft: rgba(180, 35, 24, 0.1);
        --neutral-soft: rgba(57, 95, 162, 0.1);
        --shadow: 0 20px 50px -24px rgba(24, 34, 53, 0.18), 0 1px 3px rgba(24, 34, 53, 0.06);
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --bg: #0b101b;
          --card: #111827;
          --fg: #f1f5f9;
          --muted: #94a3b8;
          --border: rgba(148, 163, 184, 0.14);
          --accent: #7aa0e0;
          --success: #4ade80;
          --success-soft: rgba(74, 222, 128, 0.14);
          --error: #f87171;
          --error-soft: rgba(248, 113, 113, 0.16);
          --neutral-soft: rgba(122, 160, 224, 0.14);
          --shadow: 0 24px 60px -24px rgba(0, 0, 0, 0.55), 0 1px 3px rgba(0, 0, 0, 0.35);
        }
      }
      *, *::before, *::after { box-sizing: border-box; }
      html, body {
        margin: 0;
        min-height: 100%;
        background: var(--bg);
        color: var(--fg);
        font-family: "Geist Sans", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        -webkit-font-smoothing: antialiased;
      }
      body {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        min-height: 100dvh;
        padding: 24px;
      }
      .shell {
        width: 100%;
        max-width: 440px;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 24px;
      }
      .wordmark {
        font-family: "EB Garamond", Georgia, "Times New Roman", serif;
        font-size: 28px;
        font-weight: 500;
        letter-spacing: -0.02em;
        line-height: 1;
        color: var(--accent);
        margin: 0;
      }
      .card {
        width: 100%;
        background: var(--card);
        border: 1px solid var(--border);
        border-radius: 20px;
        padding: 36px 32px;
        text-align: center;
        box-shadow: var(--shadow);
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 16px;
      }
      .badge-icon {
        width: 52px;
        height: 52px;
        border-radius: 999px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      .badge-icon.success { background: var(--success-soft); color: var(--success); }
      .badge-icon.error { background: var(--error-soft); color: var(--error); }
      .badge-icon.not_found { background: var(--neutral-soft); color: var(--accent); }
      .pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 4px 12px;
        border-radius: 999px;
        font-size: 12px;
        font-weight: 500;
        letter-spacing: 0.01em;
      }
      .pill.success { background: var(--success-soft); color: var(--success); }
      .pill.error { background: var(--error-soft); color: var(--error); }
      .pill.not_found { background: var(--neutral-soft); color: var(--accent); }
      h1 {
        margin: 0;
        font-family: "EB Garamond", Georgia, "Times New Roman", serif;
        font-size: 28px;
        font-weight: 500;
        line-height: 1.2;
        letter-spacing: -0.01em;
        color: var(--fg);
      }
      p.lead {
        margin: 0;
        font-size: 15px;
        line-height: 1.55;
        color: var(--muted);
        max-width: 34ch;
      }
      .divider {
        width: 100%;
        height: 1px;
        background: var(--border);
        margin: 4px 0;
      }
      p.hint {
        margin: 0;
        font-size: 13px;
        line-height: 1.5;
        color: var(--muted);
      }
      footer {
        font-size: 12px;
        color: var(--muted);
        opacity: 0.85;
      }
    </style>
  </head>
  <body>
    <div class="shell">
      <div class="wordmark">Lector</div>
      <main class="card" role="main">
        <div class="badge-icon ${variant}">${renderStatusIcon(variant)}</div>
        ${safePill ? `<span class="pill ${variant}">${safePill}</span>` : ""}
        <h1>${safeTitle}</h1>
        <p class="lead">${safeMessage}</p>
        ${safeHint ? `<div class="divider" aria-hidden="true"></div><p class="hint">${safeHint}</p>` : ""}
      </main>
      <footer>Secure desktop sign-in handoff</footer>
    </div>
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
        renderHtmlPage("Page Not Found", "This sign-in callback path is not valid.", {
          variant: "not_found",
          pill: "Invalid link",
          hint: "Close this tab and try signing in again from Lector Desktop.",
        }),
      );
      return;
    }

    if (settled) {
      res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
      res.end(
        renderHtmlPage(
          "Link Already Used",
          "This sign-in callback has already been completed or expired.",
          {
            variant: "error",
            pill: "Expired",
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
          "Verification Failed",
          "The security state parameter did not match this sign-in session.",
          {
            variant: "error",
            pill: "Sign-in cancelled",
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
        renderHtmlPage("Sign-in Cancelled", "Access was denied or could not be completed.", {
          variant: "error",
          pill: "Not connected",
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
          "Missing Authorization Code",
          "The sign-in response did not include a verification code.",
          {
            variant: "error",
            pill: "Sign-in failed",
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
        "Your account is now connected to Lector Desktop and your library is ready.",
        {
          variant: "success",
          pill: "Connected to Lector Desktop",
          hint: "You can safely close this browser tab and return to the app.",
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
