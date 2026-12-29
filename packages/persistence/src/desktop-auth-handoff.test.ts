import { Types } from "mongoose";
import { describe, expect, it, vi } from "vitest";
import {
  DesktopAuthHandoffModel,
  createDesktopAuthHandoffRepository,
  desktopAuthHandoffSchema,
  type DesktopAuthHandoffRecord,
} from "./index.js";

const VALID_CODE_HASH = "a".repeat(64);
const VALID_USER_ID = new Types.ObjectId();

describe("DesktopAuthHandoffModel schema & indexes", () => {
  it("uses desktop_auth_handoffs collection with unique codeHash and TTL index on expiresAt", () => {
    expect(DesktopAuthHandoffModel.collection.collectionName).toBe("desktop_auth_handoffs");
    expect(desktopAuthHandoffSchema.path("codeHash").options.unique).toBe(true);
    expect(desktopAuthHandoffSchema.path("userId").options.index).toBe(true);

    const indexes = desktopAuthHandoffSchema.indexes();
    expect(indexes).toContainEqual([
      { expiresAt: 1 },
      expect.objectContaining({ expireAfterSeconds: 0 }),
    ]);
  });

  it("validates required fields synchronously via validateSync", () => {
    const now = new Date("2026-12-30T12:00:00.000Z");
    const expiresAt = new Date(now.getTime() + 120_000);

    const validDoc = new DesktopAuthHandoffModel({
      codeHash: VALID_CODE_HASH,
      userId: VALID_USER_ID,
      redirectUri: "http://127.0.0.1:43210/callback",
      state: "state-token-123456",
      codeChallenge: "c".repeat(43),
      deviceName: "Linux Laptop",
      expiresAt,
      createdAt: now,
    });
    expect(validDoc.validateSync()).toBeUndefined();

    const missingFieldsDoc = new DesktopAuthHandoffModel({});
    const err = missingFieldsDoc.validateSync();
    expect(err).toBeDefined();
    expect(err?.errors.codeHash).toBeDefined();
    expect(err?.errors.userId).toBeDefined();
    expect(err?.errors.redirectUri).toBeDefined();
    expect(err?.errors.state).toBeDefined();
    expect(err?.errors.codeChallenge).toBeDefined();
    expect(err?.errors.expiresAt).toBeDefined();
    expect(err?.errors.createdAt).toBeDefined();
  });
});

describe("createDesktopAuthHandoffRepository", () => {
  const now = new Date("2026-12-30T12:00:00.000Z");
  const expiresAt = new Date(now.getTime() + 120_000);

  const sampleRecord: DesktopAuthHandoffRecord = {
    codeHash: VALID_CODE_HASH,
    userId: VALID_USER_ID.toHexString(),
    redirectUri: "http://127.0.0.1:43210/callback",
    state: "state-token-123456",
    codeChallenge: "c".repeat(43),
    deviceName: "Linux Laptop",
    expiresAt,
    createdAt: now,
  };

  it("creates a handoff record and returns mapped record without _id or __v", async () => {
    const createMock = vi.fn().mockResolvedValue({
      toObject: () => ({
        _id: new Types.ObjectId(),
        __v: 0,
        codeHash: sampleRecord.codeHash,
        userId: VALID_USER_ID,
        redirectUri: sampleRecord.redirectUri,
        state: sampleRecord.state,
        codeChallenge: sampleRecord.codeChallenge,
        deviceName: sampleRecord.deviceName,
        expiresAt: sampleRecord.expiresAt,
        createdAt: sampleRecord.createdAt,
      }),
    });

    const repo = createDesktopAuthHandoffRepository({
      create: createMock,
      findOneAndDelete: vi.fn(),
    });

    const created = await repo.create(sampleRecord);
    expect(createMock).toHaveBeenCalledWith({
      codeHash: sampleRecord.codeHash,
      userId: sampleRecord.userId,
      redirectUri: sampleRecord.redirectUri,
      state: sampleRecord.state,
      codeChallenge: sampleRecord.codeChallenge,
      deviceName: sampleRecord.deviceName,
      expiresAt: sampleRecord.expiresAt,
      createdAt: sampleRecord.createdAt,
    });
    expect(created).toEqual(sampleRecord);
    expect(created).not.toHaveProperty("_id");
    expect(created).not.toHaveProperty("__v");
  });

  it("omits deviceName when undefined on create and consume", async () => {
    const { deviceName: _omit, ...withoutDevice } = sampleRecord;
    const createMock = vi.fn().mockResolvedValue({
      toObject: () => ({
        _id: new Types.ObjectId(),
        codeHash: withoutDevice.codeHash,
        userId: VALID_USER_ID,
        redirectUri: withoutDevice.redirectUri,
        state: withoutDevice.state,
        codeChallenge: withoutDevice.codeChallenge,
        expiresAt: withoutDevice.expiresAt,
        createdAt: withoutDevice.createdAt,
      }),
    });
    const findOneAndDeleteMock = vi.fn().mockReturnValue({
      lean: () => ({
        exec: vi.fn().mockResolvedValue({
          _id: new Types.ObjectId(),
          codeHash: withoutDevice.codeHash,
          userId: VALID_USER_ID,
          redirectUri: withoutDevice.redirectUri,
          state: withoutDevice.state,
          codeChallenge: withoutDevice.codeChallenge,
          expiresAt: withoutDevice.expiresAt,
          createdAt: withoutDevice.createdAt,
        }),
      }),
    });

    const repo = createDesktopAuthHandoffRepository({
      create: createMock,
      findOneAndDelete: findOneAndDeleteMock,
    });

    const created = await repo.create(withoutDevice);
    expect("deviceName" in created).toBe(false);
    const createdPayload = createMock.mock.calls[0]?.[0] as Record<string, unknown> | undefined;
    expect(createdPayload).toBeDefined();
    expect(createdPayload && "deviceName" in createdPayload).toBe(false);

    const consumed = await repo.consumeByCodeHash(withoutDevice.codeHash);
    expect(consumed).toEqual(withoutDevice);
    expect("deviceName" in (consumed ?? {})).toBe(false);
  });

  it("atomically consumes by codeHash using findOneAndDelete and returns null on second consume", async () => {
    const stored = new Map<string, Record<string, unknown>>([
      [
        VALID_CODE_HASH,
        {
          _id: new Types.ObjectId(),
          codeHash: sampleRecord.codeHash,
          userId: VALID_USER_ID,
          redirectUri: sampleRecord.redirectUri,
          state: sampleRecord.state,
          codeChallenge: sampleRecord.codeChallenge,
          deviceName: sampleRecord.deviceName,
          expiresAt: sampleRecord.expiresAt,
          createdAt: sampleRecord.createdAt,
        },
      ],
    ]);

    const findOneAndDeleteMock = vi.fn((filter: { codeHash: string }) => ({
      lean: () => ({
        exec: vi.fn().mockImplementation(async () => {
          const doc = stored.get(filter.codeHash) ?? null;
          stored.delete(filter.codeHash);
          return doc;
        }),
      }),
    }));

    const repo = createDesktopAuthHandoffRepository({
      create: vi.fn(),
      findOneAndDelete: findOneAndDeleteMock,
    });

    const first = await repo.consumeByCodeHash(VALID_CODE_HASH);
    const second = await repo.consumeByCodeHash(VALID_CODE_HASH);

    expect(findOneAndDeleteMock).toHaveBeenCalledWith({ codeHash: VALID_CODE_HASH });
    expect(findOneAndDeleteMock).toHaveBeenCalledTimes(2);
    expect(first).toEqual(sampleRecord);
    expect(second).toBeNull();
  });
});
