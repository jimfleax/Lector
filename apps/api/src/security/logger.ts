export type LogLevel = "debug" | "info" | "warn" | "error";

export interface MetadataLogger {
  debug(event: string, metadata?: Record<string, unknown>): void;
  info(event: string, metadata?: Record<string, unknown>): void;
  warn(event: string, metadata?: Record<string, unknown>): void;
  error(event: string, metadata?: Record<string, unknown>): void;
}

export interface CreateMetadataLoggerOptions {
  readonly write?: (line: string) => void;
  readonly now?: () => Date;
}

const REDACTED = "[REDACTED]";
const MAX_DEPTH = 8;

const SENSITIVE_KEYS = new Set([
  "authorization",
  "cookie",
  "setcookie",
  "token",
  "idtoken",
  "sessiontoken",
  "accesstoken",
  "refreshtoken",
  "tokenhash",
  "secret",
  "sessionsecret",
  "password",
  "email",
  "mongodburi",
  "csrftoken",
  "xcsrftoken",
  "apikey",
  "privatekey",
  "encryptionkey",
  "backupencryptionkey",
  "clientsecret",
  "cronsecret",
  "code",
  "codeverifier",
  "resumetoken",
  "xdeletionresumetoken",
  "deletionresumetoken",
  "ticket",
  "state",
  "credential",
  "credentials",
]);

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEYS.has(normalizeKey(key));
}

function sanitizeValue(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (value instanceof Error) {
    return { name: value.name };
  }
  if (typeof value !== "object") {
    return String(value);
  }
  if (depth >= MAX_DEPTH) {
    return "[MaxDepth]";
  }
  if (seen.has(value)) {
    return "[Circular]";
  }

  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, seen, depth + 1));
  }

  const sanitized: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveKey(key)) {
      sanitized[key] = REDACTED;
    } else {
      sanitized[key] = sanitizeValue(entry, seen, depth + 1);
    }
  }
  return sanitized;
}

function defaultWrite(line: string): void {
  process.stdout.write(`${line}\n`);
}

export function createMetadataLogger(options: CreateMetadataLoggerOptions = {}): MetadataLogger {
  const write = options.write ?? defaultWrite;
  const now = options.now ?? (() => new Date());

  const emit = (level: LogLevel, event: string, metadata?: Record<string, unknown>): void => {
    const seen = new WeakSet<object>();
    const safeMetadata =
      metadata !== undefined ? (sanitizeValue(metadata, seen, 0) as Record<string, unknown>) : {};

    const entry = {
      ...safeMetadata,
      timestamp: now().toISOString(),
      level,
      event,
    };

    write(JSON.stringify(entry));
  };

  return {
    debug: (event, metadata) => emit("debug", event, metadata),
    info: (event, metadata) => emit("info", event, metadata),
    warn: (event, metadata) => emit("warn", event, metadata),
    error: (event, metadata) => emit("error", event, metadata),
  };
}
