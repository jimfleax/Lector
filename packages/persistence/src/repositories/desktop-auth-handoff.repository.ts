import {
  DesktopAuthHandoffModel,
  type DesktopAuthHandoffDoc,
} from "../models/desktop-auth-handoff.model.js";
import { translatePersistenceError } from "./errors.js";

export interface DesktopAuthHandoffRecord {
  codeHash: string;
  userId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  deviceName?: string;
  expiresAt: Date;
  createdAt: Date;
}

export interface DesktopAuthHandoffRepository {
  create(record: DesktopAuthHandoffRecord): Promise<DesktopAuthHandoffRecord>;
  consumeByCodeHash(codeHash: string): Promise<DesktopAuthHandoffRecord | null>;
}

type DesktopAuthHandoffDocLike = Omit<DesktopAuthHandoffDoc, "_id" | "userId"> & {
  _id?: unknown;
  __v?: unknown;
  userId: { toString(): string };
};

export interface DesktopAuthHandoffModelLike {
  create(doc: Record<string, unknown>): Promise<{ toObject(): DesktopAuthHandoffDocLike }>;
  findOneAndDelete(filter: { codeHash: string }): {
    lean(): {
      exec(): Promise<DesktopAuthHandoffDocLike | null>;
    };
  };
}

function toDesktopAuthHandoffRecord(doc: DesktopAuthHandoffDocLike): DesktopAuthHandoffRecord {
  const record: DesktopAuthHandoffRecord = {
    codeHash: doc.codeHash,
    userId: doc.userId.toString(),
    redirectUri: doc.redirectUri,
    state: doc.state,
    codeChallenge: doc.codeChallenge,
    expiresAt: new Date(doc.expiresAt.getTime()),
    createdAt: new Date(doc.createdAt.getTime()),
  };
  if (doc.deviceName !== undefined) {
    record.deviceName = doc.deviceName;
  }
  return record;
}

export function createDesktopAuthHandoffRepository(
  model: DesktopAuthHandoffModelLike = DesktopAuthHandoffModel as unknown as DesktopAuthHandoffModelLike,
): DesktopAuthHandoffRepository {
  return {
    async create(record: DesktopAuthHandoffRecord): Promise<DesktopAuthHandoffRecord> {
      const payload: Record<string, unknown> = {
        codeHash: record.codeHash,
        userId: record.userId,
        redirectUri: record.redirectUri,
        state: record.state,
        codeChallenge: record.codeChallenge,
        expiresAt: record.expiresAt,
        createdAt: record.createdAt,
      };
      if (record.deviceName !== undefined) {
        payload.deviceName = record.deviceName;
      }

      try {
        const created = await model.create(payload);
        return toDesktopAuthHandoffRecord(created.toObject());
      } catch (error) {
        translatePersistenceError(error, "Desktop auth handoff codeHash already exists");
      }
    },

    async consumeByCodeHash(codeHash: string): Promise<DesktopAuthHandoffRecord | null> {
      const doc = await model.findOneAndDelete({ codeHash }).lean().exec();
      return doc === null ? null : toDesktopAuthHandoffRecord(doc);
    },
  };
}
