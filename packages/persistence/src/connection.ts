import mongoose from "mongoose";

// ─── Types ───────────────────────────────────────────────────────────

export type DatabaseRuntimeMode = "serverless" | "stateful";

export interface DatabaseLogger {
  info?: ((msg: string) => void) | undefined;
  warn?: ((msg: string) => void) | undefined;
  error?: ((msg: string | Error, ...args: unknown[]) => void) | undefined;
}

export interface ConnectDatabaseOptions {
  retries?: number | undefined;
  initialBackoffMs?: number | undefined;
  maxBackoffMs?: number | undefined;
  jitter?: boolean | undefined;
  runtime?: DatabaseRuntimeMode | undefined;
  mongooseOptions?: mongoose.ConnectOptions | undefined;
  logger?: DatabaseLogger | undefined;
}

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
}

// ─── Runtime Tuning Defaults ─────────────────────────────────────────

export const SERVERLESS_MONGOOSE_OPTIONS: Readonly<mongoose.ConnectOptions> = Object.freeze({
  maxPoolSize: 2,
  minPoolSize: 0,
  serverSelectionTimeoutMS: 3000,
  socketTimeoutMS: 30000,
  bufferCommands: false,
});

export const STATEFUL_MONGOOSE_OPTIONS: Readonly<mongoose.ConnectOptions> = Object.freeze({
  maxPoolSize: 10,
  minPoolSize: 2,
  serverSelectionTimeoutMS: 5000,
  socketTimeoutMS: 45000,
  bufferCommands: false,
});

export function isServerlessRuntime(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(env.VERCEL || env.VERCEL_ENV || env.AWS_LAMBDA_FUNCTION_NAME);
}

export function getDefaultMongooseOptions(runtime?: DatabaseRuntimeMode): mongoose.ConnectOptions {
  const mode = runtime ?? (isServerlessRuntime() ? "serverless" : "stateful");
  return mode === "serverless"
    ? { ...SERVERLESS_MONGOOSE_OPTIONS }
    : { ...STATEFUL_MONGOOSE_OPTIONS };
}

// ─── Global Cache ────────────────────────────────────────────────────

declare global {
  // eslint-disable-next-line no-var
  var __lectorMongooseCache: MongooseCache | undefined;
}

function getCache(): MongooseCache {
  if (!globalThis.__lectorMongooseCache) {
    globalThis.__lectorMongooseCache = { conn: null, promise: null };
  }
  return globalThis.__lectorMongooseCache;
}

// ─── Custom Error ────────────────────────────────────────────────────

export interface DatabaseConnectionErrorOptions {
  cause?: unknown;
  attempts?: number | undefined;
  uri?: string | undefined;
}

export class DatabaseConnectionError extends Error {
  public readonly attempts: number;
  public readonly sanitizedUri?: string | undefined;

  constructor(message: string, options?: DatabaseConnectionErrorOptions) {
    super(message);
    this.name = "DatabaseConnectionError";
    this.attempts = options?.attempts ?? 0;
    this.sanitizedUri = options?.uri;
    if (options?.cause !== undefined) {
      this.cause = options.cause;
    }
    Object.setPrototypeOf(this, DatabaseConnectionError.prototype);
  }
}

// ─── Credential Masking ──────────────────────────────────────────────

export function maskMongoUri(uri?: string): string {
  if (!uri || typeof uri !== "string") {
    return "";
  }
  try {
    return uri.replace(/\/\/([^/?#@]+)@/, (_match, creds: string) => {
      const separatorIdx = creds.indexOf(":");
      return separatorIdx >= 0 ? `//${creds.slice(0, separatorIdx)}:****@` : "//****@";
    });
  } catch {
    return "mongodb://[masked]";
  }
}

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, (match) => maskMongoUri(match));
}

// ─── Connection Lifecycle Listeners ──────────────────────────────────

let listenersAttached = false;
let activeLogger: DatabaseLogger = console;

function setupConnectionListeners(logger: DatabaseLogger): void {
  activeLogger = logger;
  if (listenersAttached) {
    return;
  }
  listenersAttached = true;

  mongoose.connection.on("connected", () => {
    activeLogger.info?.("[MongoDB] Connection established successfully.");
  });
  mongoose.connection.on("error", (err: unknown) => {
    activeLogger.error?.(`[MongoDB] Runtime connection error: ${sanitizeErrorMessage(err)}`);
  });
  mongoose.connection.on("disconnected", () => {
    activeLogger.warn?.("[MongoDB] Connection lost. Invalidating cache.");
    const cache = getCache();
    const hadActiveConnection = cache.conn !== null;
    cache.conn = null;
    // Only clear an in-flight promise when a previously active connection drops,
    // so transient failures during a retry loop keep single-flight coalescing intact.
    if (hadActiveConnection) {
      cache.promise = null;
    }
  });
}

// ─── Connect (with retry, caching, coalescing) ──────────────────────

export async function connectDatabase(
  uri?: string,
  optionsOrRetries: ConnectDatabaseOptions | number = 3,
): Promise<typeof mongoose> {
  const options: ConnectDatabaseOptions =
    typeof optionsOrRetries === "number" ? { retries: optionsOrRetries } : optionsOrRetries;
  const targetUri = uri ?? process.env.MONGODB_URI;

  // Fail-fast: validate URI before any retry attempts
  if (!targetUri || typeof targetUri !== "string" || targetUri.trim() === "") {
    throw new DatabaseConnectionError(
      "MongoDB URI is required. Provide a valid connection string or set MONGODB_URI.",
      { attempts: 0, uri: "" },
    );
  }

  const cache = getCache();
  const logger = options.logger ?? console;

  // 1. Reuse existing connection if active
  if (cache.conn && mongoose.connection.readyState === 1) {
    return cache.conn;
  }
  if (mongoose.connection.readyState === 1) {
    cache.conn = mongoose;
    return mongoose;
  }

  // 2. Coalesce concurrent connection attempts (single-flight pattern)
  if (cache.promise) {
    return cache.promise;
  }

  // 3. Initiate retry mechanism with Full Jitter backoff
  const retries = Math.max(1, options.retries ?? 3);
  const initialBackoffMs = options.initialBackoffMs ?? 1000;
  const maxBackoffMs = options.maxBackoffMs ?? 5000;
  const useJitter = options.jitter ?? true;

  setupConnectionListeners(logger);

  const connectPromise = (async (): Promise<typeof mongoose> => {
    let lastError: unknown;

    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const defaultOptions: mongoose.ConnectOptions = {
          ...getDefaultMongooseOptions(options.runtime),
          ...options.mongooseOptions,
        };

        await mongoose.connect(targetUri, defaultOptions);
        cache.conn = mongoose;
        return mongoose;
      } catch (err: unknown) {
        lastError = err;
        cache.conn = null;
        const safeMessage = sanitizeErrorMessage(err);

        if (attempt < retries) {
          const expDelay = Math.min(initialBackoffMs * 2 ** (attempt - 1), maxBackoffMs);
          const delay = useJitter ? Math.floor(Math.random() * expDelay) + 50 : expDelay;
          logger.warn?.(
            `[MongoDB] Attempt ${attempt}/${retries} failed: ${safeMessage}. Retrying in ${delay}ms...`,
          );
          await new Promise<void>((resolve) => {
            setTimeout(resolve, delay);
          });
        } else {
          logger.error?.(`[MongoDB] Connection failed after ${retries} attempts: ${safeMessage}`);
        }
      }
    }

    cache.promise = null;
    throw new DatabaseConnectionError(
      `Failed to connect to MongoDB after ${retries} attempts. Cause: ${sanitizeErrorMessage(lastError)}`,
      { cause: lastError, attempts: retries, uri: maskMongoUri(targetUri) },
    );
  })();

  cache.promise = connectPromise;

  try {
    return await connectPromise;
  } catch (error: unknown) {
    if (cache.promise === connectPromise) {
      cache.promise = null;
    }
    cache.conn = null;
    throw error;
  }
}

// ─── Disconnect ──────────────────────────────────────────────────────

export async function disconnectDatabase(): Promise<void> {
  const cache = getCache();
  try {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  } finally {
    cache.conn = null;
    cache.promise = null;
  }
}

// ─── Test Helper ─────────────────────────────────────────────────────

export function _resetConnectionCacheForTesting(): void {
  const cache = getCache();
  cache.conn = null;
  cache.promise = null;
}
