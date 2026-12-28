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

function renderHtmlPage(title: string, message: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${title}</title>
  </head>
  <body>
    <main>
      <h1>${title}</h1>
      <p>${message}</p>
    </main>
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
      res.end(renderHtmlPage("Not Found", "Invalid OAuth callback path."));
      return;
    }

    if (settled) {
      res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
      res.end(renderHtmlPage("OAuth Error", "This OAuth callback has already been used."));
      return;
    }

    const state = requestUrl.searchParams.get("state");
    if (!state || !statesMatch(state, expectedState)) {
      res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
      res.end(renderHtmlPage("OAuth Error", "Invalid or missing OAuth state parameter."));
      settleError(new Error("OAuth callback rejected: invalid or missing state"));
      return;
    }

    const oauthError = requestUrl.searchParams.get("error");
    if (oauthError) {
      res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
      res.end(renderHtmlPage("OAuth Error", "Sign-in was denied or failed. Return to Lector."));
      settleError(new Error(`OAuth callback returned error: ${oauthError}`));
      return;
    }

    const code = requestUrl.searchParams.get("code");
    if (!code) {
      res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
      res.end(renderHtmlPage("OAuth Error", "Missing authorization code."));
      settleError(new Error("OAuth callback rejected: missing authorization code"));
      return;
    }

    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(renderHtmlPage("Sign-in Complete", "You may close this tab and return to Lector."));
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
