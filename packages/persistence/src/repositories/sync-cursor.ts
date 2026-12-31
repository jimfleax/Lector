import { MAX_CURSOR_LENGTH, ValidationError } from "@lector/application";
import { isSyncEntityType, type SyncEntityType } from "@lector/domain";

export interface SyncEntityWatermark {
  readonly ts: string;
  readonly id: string;
}

export type SyncEntityWatermarks = Partial<Record<SyncEntityType, SyncEntityWatermark>>;

export interface SyncCursorWatermark {
  readonly v: 1;
  readonly watermarks: SyncEntityWatermarks;
}

export function encodeSyncCursor(watermarks: SyncEntityWatermarks): string {
  const normalized: SyncEntityWatermarks = {};
  for (const [entityType, watermark] of Object.entries(watermarks)) {
    if (watermark === undefined) {
      continue;
    }
    if (!isSyncEntityType(entityType)) {
      throw new ValidationError(`Invalid sync cursor entity type: ${entityType}`);
    }
    normalized[entityType] = {
      ts: watermark.ts,
      id: watermark.id,
    };
  }

  const payload: SyncCursorWatermark = {
    v: 1,
    watermarks: normalized,
  };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

export function decodeSyncCursor(cursor: string): SyncCursorWatermark {
  if (
    typeof cursor !== "string" ||
    cursor.trim().length === 0 ||
    cursor.length > MAX_CURSOR_LENGTH
  ) {
    throw new ValidationError("Invalid sync cursor");
  }

  let parsed: unknown;
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    parsed = JSON.parse(raw);
  } catch {
    throw new ValidationError("Invalid sync cursor");
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new ValidationError("Invalid sync cursor");
  }

  const candidate = parsed as { v?: unknown; watermarks?: unknown };
  if (candidate.v !== 1) {
    throw new ValidationError("Unsupported sync cursor version");
  }
  if (
    typeof candidate.watermarks !== "object" ||
    candidate.watermarks === null ||
    Array.isArray(candidate.watermarks)
  ) {
    throw new ValidationError("Invalid sync cursor watermarks");
  }

  const watermarks: SyncEntityWatermarks = {};
  for (const [key, rawValue] of Object.entries(candidate.watermarks as Record<string, unknown>)) {
    if (!isSyncEntityType(key)) {
      throw new ValidationError(`Invalid sync cursor entity type: ${key}`);
    }
    if (typeof rawValue !== "object" || rawValue === null || Array.isArray(rawValue)) {
      throw new ValidationError(`Invalid watermark for entity type: ${key}`);
    }
    const wm = rawValue as { ts?: unknown; id?: unknown };
    if (typeof wm.ts !== "string" || typeof wm.id !== "string" || wm.id.length === 0) {
      throw new ValidationError(`Invalid watermark fields for entity type: ${key}`);
    }
    const tsDate = new Date(wm.ts);
    if (!Number.isFinite(tsDate.getTime())) {
      throw new ValidationError(`Invalid watermark timestamp for entity type: ${key}`);
    }
    watermarks[key] = {
      ts: wm.ts,
      id: wm.id,
    };
  }

  return { v: 1, watermarks };
}
