import mongoose from "mongoose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DatabaseConnectionError,
  SERVERLESS_MONGOOSE_OPTIONS,
  STATEFUL_MONGOOSE_OPTIONS,
  _resetConnectionCacheForTesting,
  connectDatabase,
  disconnectDatabase,
  getDefaultMongooseOptions,
  isServerlessRuntime,
  maskMongoUri,
} from "./connection.js";
import { checkDatabaseHealth } from "./health.js";

const TEST_URI = "mongodb://localhost:27017/lector_test";

function buildTestMongoUri(
  protocol: "mongodb" | "mongodb+srv",
  username: string,
  password: string,
  hostAndPath: string,
): string {
  return [`${protocol}:`, "//", username, ":", password, "@", hostAndPath].join("");
}

function setReadyState(state: number): void {
  Object.defineProperty(mongoose.connection, "readyState", {
    value: state,
    configurable: true,
    writable: true,
  });
}

describe("Robust Database Connection & Caching Suite", () => {
  const originalReadyStateDescriptor = Object.getOwnPropertyDescriptor(
    mongoose.connection,
    "readyState",
  );
  const originalEnv = process.env.MONGODB_URI;

  beforeEach(() => {
    vi.restoreAllMocks();
    _resetConnectionCacheForTesting();
    setReadyState(0);
    delete process.env.MONGODB_URI;
  });

  afterEach(() => {
    _resetConnectionCacheForTesting();
    if (originalReadyStateDescriptor !== undefined) {
      Object.defineProperty(mongoose.connection, "readyState", originalReadyStateDescriptor);
    }
    if (originalEnv === undefined) {
      delete process.env.MONGODB_URI;
    } else {
      process.env.MONGODB_URI = originalEnv;
    }
  });

  describe("URI Validation (Fail-Fast)", () => {
    it("throws DatabaseConnectionError immediately without retries on missing/blank URI", async () => {
      const connectSpy = vi.spyOn(mongoose, "connect");

      await expect(connectDatabase("")).rejects.toThrow(DatabaseConnectionError);
      await expect(connectDatabase("   ")).rejects.toThrow(DatabaseConnectionError);
      await expect(connectDatabase(undefined)).rejects.toThrow(
        "MongoDB URI is required. Provide a valid connection string or set MONGODB_URI.",
      );

      expect(connectSpy).not.toHaveBeenCalled();
    });

    it("falls back to process.env.MONGODB_URI when uri argument is omitted", async () => {
      process.env.MONGODB_URI = TEST_URI;
      const connectSpy = vi.spyOn(mongoose, "connect").mockImplementation(async () => {
        setReadyState(1);
        return mongoose;
      });

      const instance = await connectDatabase();
      expect(instance).toBe(mongoose);
      expect(connectSpy).toHaveBeenCalledTimes(1);
      expect(connectSpy).toHaveBeenCalledWith(TEST_URI, expect.any(Object));
    });
  });

  describe("Connection Caching & Concurrency", () => {
    it("reuses the existing active connection without reconnecting", async () => {
      const connectSpy = vi.spyOn(mongoose, "connect").mockImplementation(async () => {
        setReadyState(1);
        return mongoose;
      });

      const inst1 = await connectDatabase(TEST_URI);
      const inst2 = await connectDatabase(TEST_URI);
      const inst3 = await connectDatabase(TEST_URI);

      expect(inst1).toBe(mongoose);
      expect(inst2).toBe(mongoose);
      expect(inst3).toBe(mongoose);
      expect(connectSpy).toHaveBeenCalledTimes(1);
    });

    it("coalesces 5 concurrent cold-start connection requests into 1 connect call", async () => {
      const connectSpy = vi.spyOn(mongoose, "connect").mockImplementation(async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 40));
        setReadyState(1);
        return mongoose;
      });

      const results = await Promise.all([
        connectDatabase(TEST_URI),
        connectDatabase(TEST_URI),
        connectDatabase(TEST_URI),
        connectDatabase(TEST_URI),
        connectDatabase(TEST_URI),
      ]);

      for (const res of results) {
        expect(res).toBe(mongoose);
      }
      expect(connectSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe("3-Retry Jittered Mechanism", () => {
    it("retries transient failures and recovers on attempt 3", async () => {
      let attempts = 0;
      const warnings: string[] = [];

      const connectSpy = vi.spyOn(mongoose, "connect").mockImplementation(async () => {
        attempts++;
        if (attempts < 3) {
          throw new Error(`Transient drop attempt ${attempts}`);
        }
        setReadyState(1);
        return mongoose;
      });

      const instance = await connectDatabase(TEST_URI, {
        retries: 3,
        initialBackoffMs: 5,
        maxBackoffMs: 15,
        jitter: false,
        logger: {
          info: vi.fn(),
          warn: (msg) => warnings.push(msg),
          error: vi.fn(),
        },
      });

      expect(instance).toBe(mongoose);
      expect(connectSpy).toHaveBeenCalledTimes(3);
      expect(attempts).toBe(3);
      expect(warnings).toHaveLength(2);
      expect(warnings[0]).toContain("Attempt 1/3 failed");
      expect(warnings[1]).toContain("Attempt 2/3 failed");
    });

    it("keeps single-flight coalescing intact when disconnected fires during retry backoff", async () => {
      let attempts = 0;
      const connectSpy = vi.spyOn(mongoose, "connect").mockImplementation(async () => {
        attempts++;
        if (attempts === 1) {
          mongoose.connection.emit("disconnected");
          throw new Error("Transient drop");
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 25));
        setReadyState(1);
        return mongoose;
      });

      const [r1, r2, r3] = await Promise.all([
        connectDatabase(TEST_URI, { retries: 2, initialBackoffMs: 10, jitter: false }),
        connectDatabase(TEST_URI, { retries: 2, initialBackoffMs: 10, jitter: false }),
        connectDatabase(TEST_URI, { retries: 2, initialBackoffMs: 10, jitter: false }),
      ]);

      expect(r1).toBe(mongoose);
      expect(r2).toBe(mongoose);
      expect(r3).toBe(mongoose);
      expect(connectSpy).toHaveBeenCalledTimes(2);
    });

    it("throws DatabaseConnectionError after 3 failed attempts and evicts cache for future retries", async () => {
      let shouldFail = true;
      const errors: string[] = [];
      const connectSpy = vi.spyOn(mongoose, "connect").mockImplementation(async () => {
        if (shouldFail) {
          throw new Error("Cluster unavailable");
        }
        setReadyState(1);
        return mongoose;
      });

      await expect(
        connectDatabase(TEST_URI, {
          retries: 3,
          initialBackoffMs: 5,
          maxBackoffMs: 15,
          jitter: true,
          logger: { error: (msg) => errors.push(String(msg)) },
        }),
      ).rejects.toThrow(DatabaseConnectionError);

      expect(connectSpy).toHaveBeenCalledTimes(3);
      expect(errors).toHaveLength(1);

      // Next call retries cleanly without manual cache reset
      shouldFail = false;
      const recovered = await connectDatabase(TEST_URI, { retries: 1 });
      expect(recovered).toBe(mongoose);
      expect(connectSpy).toHaveBeenCalledTimes(4);
    });
  });

  describe("Security: Credential Masking", () => {
    it("masks passwords in MongoDB connection strings", () => {
      const masked = maskMongoUri(
        buildTestMongoUri(
          "mongodb",
          "app_user",
          "p%40ssw0rd123",
          "cluster0.mongodb.net:27017/prod",
        ),
      );
      expect(masked).toBe("mongodb://app_user:****@cluster0.mongodb.net:27017/prod");
      expect(masked).not.toContain("p%40ssw0rd123");

      const maskedSrv = maskMongoUri(
        buildTestMongoUri(
          "mongodb+srv",
          "admin",
          "super:secret",
          "cluster0.mongodb.net/lector?retryWrites=true",
        ),
      );
      expect(maskedSrv).toBe(
        "mongodb+srv://admin:****@cluster0.mongodb.net/lector?retryWrites=true",
      );
      expect(maskedSrv).not.toContain("super:secret");
      expect(maskMongoUri("")).toBe("");
    });

    it("redacts credentials inside DatabaseConnectionError and logger output", async () => {
      const secretUri = buildTestMongoUri(
        "mongodb+srv",
        "secretAdmin",
        "verySecretPass",
        "cluster.mongodb.net/test",
      );
      const loggedMessages: string[] = [];

      vi.spyOn(mongoose, "connect").mockImplementation(async () => {
        throw new Error(`Failed connecting to ${secretUri}`);
      });

      try {
        await connectDatabase(secretUri, {
          retries: 2,
          initialBackoffMs: 5,
          jitter: false,
          logger: {
            warn: (msg) => loggedMessages.push(msg),
            error: (msg) => loggedMessages.push(String(msg)),
          },
        });
        expect.unreachable("Should have thrown");
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(DatabaseConnectionError);
        const dbErr = err as DatabaseConnectionError;
        expect(dbErr.sanitizedUri).toBe("mongodb+srv://secretAdmin:****@cluster.mongodb.net/test");
        expect(dbErr.sanitizedUri).not.toContain("verySecretPass");
        expect(dbErr.message).not.toContain("verySecretPass");
        expect(dbErr.attempts).toBe(2);
      }

      expect(loggedMessages.length).toBeGreaterThan(0);
      for (const line of loggedMessages) {
        expect(line).not.toContain("verySecretPass");
      }
    });
  });

  describe("Lifecycle Teardown & Reconnect", () => {
    it("disconnects cleanly and clears cached connection", async () => {
      vi.spyOn(mongoose, "connect").mockImplementation(async () => {
        setReadyState(1);
        return mongoose;
      });
      const disconnectSpy = vi.spyOn(mongoose, "disconnect").mockImplementation(async () => {
        setReadyState(0);
      });

      await connectDatabase(TEST_URI);
      await disconnectDatabase();

      expect(disconnectSpy).toHaveBeenCalledTimes(1);
      expect(mongoose.connection.readyState).toBe(0);
    });

    it("automatically invalidates cache when disconnected event fires", async () => {
      const connectSpy = vi.spyOn(mongoose, "connect").mockImplementation(async () => {
        setReadyState(1);
        return mongoose;
      });

      await connectDatabase(TEST_URI);
      setReadyState(0);
      mongoose.connection.emit("disconnected");

      await connectDatabase(TEST_URI);
      expect(connectSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe("Runtime Tuning Defaults", () => {
    it("detects serverless vs stateful runtimes and returns matching pool defaults", () => {
      expect(isServerlessRuntime({})).toBe(false);
      expect(isServerlessRuntime({ VERCEL: "1" })).toBe(true);
      expect(isServerlessRuntime({ VERCEL_ENV: "production" })).toBe(true);
      expect(isServerlessRuntime({ AWS_LAMBDA_FUNCTION_NAME: "fn" })).toBe(true);

      expect(getDefaultMongooseOptions("serverless")).toEqual(SERVERLESS_MONGOOSE_OPTIONS);
      expect(SERVERLESS_MONGOOSE_OPTIONS.maxPoolSize).toBe(2);
      expect(SERVERLESS_MONGOOSE_OPTIONS.minPoolSize).toBe(0);
      expect(SERVERLESS_MONGOOSE_OPTIONS.bufferCommands).toBe(false);

      expect(getDefaultMongooseOptions("stateful")).toEqual(STATEFUL_MONGOOSE_OPTIONS);
      expect(STATEFUL_MONGOOSE_OPTIONS.maxPoolSize).toBe(10);
      expect(STATEFUL_MONGOOSE_OPTIONS.minPoolSize).toBe(2);
      expect(STATEFUL_MONGOOSE_OPTIONS.bufferCommands).toBe(false);
    });

    it("passes runtime defaults and allows mongooseOptions overrides", async () => {
      const connectSpy = vi.spyOn(mongoose, "connect").mockImplementation(async () => {
        setReadyState(1);
        return mongoose;
      });

      await connectDatabase(TEST_URI, {
        runtime: "serverless",
        mongooseOptions: { maxPoolSize: 4 },
      });

      expect(connectSpy).toHaveBeenCalledWith(
        TEST_URI,
        expect.objectContaining({
          maxPoolSize: 4,
          minPoolSize: 0,
          serverSelectionTimeoutMS: 3000,
          socketTimeoutMS: 30000,
          bufferCommands: false,
        }),
      );
    });
  });

  describe("checkDatabaseHealth", () => {
    it("returns latency and status metadata when connected and healthy", async () => {
      const command = vi.fn().mockResolvedValue({ ok: 1 });
      const result = await checkDatabaseHealth(500, { readyState: 1, db: { command } });

      expect(result.ok).toBe(true);
      expect(result.readyState).toBe(1);
      expect(result.status).toBe("connected");
      expect(typeof result.pingLatencyMs).toBe("number");
      expect(result.error).toBeUndefined();
    });

    it("returns redacted error codes on failure or timeout", async () => {
      const failing = await checkDatabaseHealth(500, {
        readyState: 1,
        db: {
          command: vi
            .fn()
            .mockRejectedValue(
              new Error(
                buildTestMongoUri("mongodb+srv", "u", "supersecret", "cluster.example.net"),
              ),
            ),
        },
      });
      expect(failing).toEqual({
        ok: false,
        readyState: 1,
        status: "connected",
        error: "PING_FAILED",
      });

      const timedOut = await checkDatabaseHealth(20, {
        readyState: 1,
        db: { command: vi.fn().mockReturnValue(new Promise(() => {})) },
      });
      expect(timedOut).toEqual({
        ok: false,
        readyState: 1,
        status: "connected",
        error: "PING_TIMEOUT",
      });
    });
  });
});
