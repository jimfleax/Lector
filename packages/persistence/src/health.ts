import mongoose from "mongoose";

export type DatabaseHealthStatus = "ok" | "unavailable";

export interface DatabaseHealthDetails {
  readonly ok: boolean;
  readonly readyState: number;
  readonly status: string;
  readonly pingLatencyMs?: number | undefined;
  readonly error?: string | undefined;
}

export interface PingableDb {
  command(command: { ping: 1 }, options?: { timeoutMS?: number }): Promise<unknown>;
}

export interface PingableConnection {
  readonly readyState: number;
  readonly db?: PingableDb | undefined;
}

const DEFAULT_PING_TIMEOUT_MS = 5000;
const CONNECTION_STATUS_NAMES = [
  "disconnected",
  "connected",
  "connecting",
  "disconnecting",
] as const;

/**
 * Ping the active MongoDB connection with a hard timeout and return structured health metadata.
 * Never leaks connection URIs or raw driver error messages.
 */
export async function checkDatabaseHealth(
  timeoutMs = DEFAULT_PING_TIMEOUT_MS,
  connection: PingableConnection = mongoose.connection,
): Promise<DatabaseHealthDetails> {
  const readyState = connection.readyState;
  const status = CONNECTION_STATUS_NAMES[readyState] ?? "unknown";

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return { ok: false, readyState, status, error: "INVALID_TIMEOUT" };
  }
  if (readyState !== 1 || connection.db === undefined) {
    return { ok: false, readyState, status };
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const start = Date.now();
  try {
    const pingPromise = connection.db.command({ ping: 1 }, { timeoutMS: Math.ceil(timeoutMs) });
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error("PING_TIMEOUT"));
      }, timeoutMs);
    });
    await Promise.race([pingPromise, timeoutPromise]);
    return { ok: true, readyState, status, pingLatencyMs: Date.now() - start };
  } catch (err: unknown) {
    const errorCode =
      err instanceof Error && err.message === "PING_TIMEOUT" ? "PING_TIMEOUT" : "PING_FAILED";
    return { ok: false, readyState, status, error: errorCode };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * Ping the active MongoDB connection with a hard timeout.
 * Returns "ok" or "unavailable" without leaking connection URIs or error details.
 */
export async function pingDatabase(
  timeoutMs = DEFAULT_PING_TIMEOUT_MS,
  connection: PingableConnection = mongoose.connection,
): Promise<DatabaseHealthStatus> {
  const health = await checkDatabaseHealth(timeoutMs, connection);
  return health.ok ? "ok" : "unavailable";
}
