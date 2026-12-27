import { z } from "zod";

export interface EnvValidationErrorItem {
  key: string;
  code: string;
}

const emptyToUndefined = (value: unknown): unknown => {
  if (typeof value === "string" && value.trim() === "") {
    return undefined;
  }
  return value;
};

const optionalString = z.preprocess(emptyToUndefined, z.string().min(1).optional());
const optionalUrl = z.preprocess(emptyToUndefined, z.string().url().optional());

const mongoUriSchema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .refine((val) => val.startsWith("mongodb://") || val.startsWith("mongodb+srv://"), {
      message: "Must start with mongodb:// or mongodb+srv://",
    })
    .optional(),
);

const sessionSecretSchema = z.preprocess(emptyToUndefined, z.string().min(32).optional());

const BASE64_REGEX = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const encryptionKey32Schema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .refine((val) => BASE64_REGEX.test(val) && Buffer.from(val, "base64").byteLength === 32, {
      message: "Must be a 32-byte base64-encoded key",
    })
    .optional(),
);

const portSchema = z.preprocess((value) => {
  const normalized = emptyToUndefined(value);
  if (normalized === undefined) {
    return 3001;
  }
  if (typeof normalized === "string" && /^\d+$/.test(normalized.trim())) {
    return Number(normalized.trim());
  }
  return normalized;
}, z.number().int().min(1).max(65535));

const ApiEnvSchema = z
  .object({
    NODE_ENV: z.preprocess(
      emptyToUndefined,
      z.enum(["development", "test", "production"]).default("development"),
    ),
    VERCEL_ENV: z.preprocess(
      emptyToUndefined,
      z.enum(["development", "preview", "production"]).optional(),
    ),
    PORT: portSchema,
    API_BASE_URL: optionalUrl,
    WEB_ORIGIN: optionalUrl,

    // Phase-gated optional fields (validated when non-empty)
    MONGODB_URI: mongoUriSchema,
    SESSION_SECRET: sessionSecretSchema,
    COOKIE_DOMAIN: optionalString,
    GOOGLE_CLIENT_ID: optionalString,
    GOOGLE_CLIENT_SECRET: optionalString,
    GOOGLE_DRIVE_REDIRECT_URI: optionalUrl,
    DRIVE_TOKEN_ENCRYPTION_KEY: encryptionKey32Schema,
    DRIVE_TOKEN_KEY_VERSION: z.preprocess(emptyToUndefined, z.string().min(1).default("v1")),
    DRIVE_TOKEN_ENCRYPTION_KEY_PREV: encryptionKey32Schema,
    // Multi-provider AI waterfall (backend-only; NEVER prefix with VITE_)
    GEMINI_API_KEY: optionalString,
    MISTRAL_API_KEY: optionalString,
    CLOUDFLARE_ACCOUNT_ID: optionalString,
    CLOUDFLARE_AI_API_TOKEN: optionalString,
    // Deprecated — kept optional for backward compatibility with existing tests
    OPENROUTER_API_KEY: optionalString,
    OPENROUTER_BASE_URL: z.preprocess(
      emptyToUndefined,
      z.string().url().default("https://openrouter.ai/api/v1"),
    ),
    R2_ACCOUNT_ID: optionalString,
    R2_ACCESS_KEY_ID: optionalString,
    R2_SECRET_ACCESS_KEY: optionalString,
    R2_BUCKET_NAME: optionalString,
    BACKUP_ENCRYPTION_KEY: optionalString,
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === "production") {
      if (env.API_BASE_URL === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.invalid_type,
          expected: "string",
          received: "undefined",
          path: ["API_BASE_URL"],
          message: "Required in production",
        });
      }
      if (env.WEB_ORIGIN === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.invalid_type,
          expected: "string",
          received: "undefined",
          path: ["WEB_ORIGIN"],
          message: "Required in production",
        });
      }
    }

    if (env.VERCEL_ENV === "preview" && env.MONGODB_URI !== undefined) {
      const dbName = extractMongoDbName(env.MONGODB_URI);
      if (dbName.toLowerCase().includes("prod")) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["MONGODB_URI"],
          message: "Preview environment must not target a production database",
        });
      }
    }
  });

function extractMongoDbName(uri: string): string {
  const match = /^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]*)/.exec(uri);
  return match?.[1] ?? "";
}

export type ApiEnv = Omit<z.infer<typeof ApiEnvSchema>, "API_BASE_URL" | "WEB_ORIGIN"> & {
  API_BASE_URL: string;
  WEB_ORIGIN: string;
};

/**
 * Formats Zod env validation issues into redacted `{ key, code }` entries.
 * Never includes raw input values or error messages that might echo secrets.
 */
export function formatEnvErrors(error: z.ZodError): EnvValidationErrorItem[] {
  return error.issues.map((issue) => ({
    key: issue.path.length > 0 ? issue.path.join(".") : "ROOT",
    code: issue.code,
  }));
}

export function parseApiEnv(raw: Record<string, string | undefined>): ApiEnv {
  const parsed = ApiEnvSchema.safeParse(raw);
  if (!parsed.success) {
    const summary = formatEnvErrors(parsed.error)
      .map((item) => `${item.key} (${item.code})`)
      .join(", ");
    throw new Error(`Invalid API environment configuration: ${summary}`);
  }

  return {
    ...parsed.data,
    API_BASE_URL: parsed.data.API_BASE_URL ?? "http://localhost:3001",
    WEB_ORIGIN: parsed.data.WEB_ORIGIN ?? "http://localhost:5173",
  };
}
