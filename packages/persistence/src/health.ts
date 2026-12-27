import mongoose from "mongoose";

export type DatabaseHealthStatus = "ok" | "unavailable";

export interface PingableDb {
  command(command: { ping: 1 }, options?: { timeoutMS?: number }): Promise<unknown>;
}

export interface PingableConnection {
  readonly readyState: number;
  readonly db?: PingableDb | undefined;
}

const DEFAULT_PING_TIMEOUT_MS = 2000;

/**
 * Ping the active MongoDB connection with a hard timeout.
 * Returns "ok" or "unavailable" without leaking connection URIs or error details.
 */
export async function pingDatabase(
  timeoutMs = DEFAULT_PING_TIMEOUT_MS,
  connection: PingableConnection = mongoose.connection,
): Promise<DatabaseHealthStatus> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return "unavailable";
  }
  if (connection.readyState !== 1 || connection.db === undefined) {
    return "unavailable";
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const pingPromise = connection.db.command({ ping: 1 }, { timeoutMS: Math.ceil(timeoutMs) });
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error("Database ping timed out"));
      }, timeoutMs);
    });
    await Promise.race([pingPromise, timeoutPromise]);
    return "ok";
  } catch {
    return "unavailable";
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
