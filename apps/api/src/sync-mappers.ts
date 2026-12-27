import type {
  PullSyncChangesResult,
  PushSyncOperationsResult,
  SyncConflictRecord,
  SyncPullEntityChange,
  SyncPushResultItem,
  SyncStatusResult,
} from "@lector/application";
import type {
  SyncConflict as SyncConflictDto,
  SyncPullItem as SyncPullItemDto,
  SyncPullResponseData,
  SyncPushResponseData,
  SyncPushResultItem as SyncPushResultItemDto,
  SyncStatusData,
} from "@lector/contracts";

const STRIPPED_KEYS = new Set(["ownerId", "_id", "__v", "schemaVersion"]);

function stripInternalFields(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripInternalFields);
  }
  if (value !== null && typeof value === "object" && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (STRIPPED_KEYS.has(key)) {
        continue;
      }
      out[key] = stripInternalFields(entry);
    }
    return out;
  }
  return value instanceof Date ? value.toISOString() : value;
}

function sanitizePayload(payload: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return stripInternalFields(payload) as Record<string, unknown>;
}

/**
 * Maps an application SyncPushResultItem to the public DTO.
 */
export function toSyncPushResultItemDto(item: SyncPushResultItem): SyncPushResultItemDto {
  const dto: SyncPushResultItemDto = {
    operationId: item.operationId,
    status: item.status,
  };
  if (item.serverRevision !== undefined) {
    dto.serverRevision = item.serverRevision;
  }
  if (item.conflictId !== undefined) {
    dto.conflictId = item.conflictId;
  }
  if (item.reason !== undefined) {
    dto.reason = item.reason;
  }
  return dto;
}

/**
 * Maps a PushSyncOperationsResult to the public response data DTO.
 */
export function toSyncPushResponseDataDto(result: PushSyncOperationsResult): SyncPushResponseData {
  return {
    results: result.results.map(toSyncPushResultItemDto),
    serverTime: result.serverTime.toISOString(),
  };
}

/**
 * Maps an application SyncPullEntityChange to the public SyncPullItem DTO.
 * Strips ownerId, _id, __v, and schemaVersion from data.
 */
export function toSyncPullItemDto(item: SyncPullEntityChange): SyncPullItemDto {
  const dto: SyncPullItemDto = {
    entityType: item.entityType,
    entityPublicId: item.entityPublicId,
    operationType: item.operationType,
    revision: item.revision,
    updatedAt: item.updatedAt.toISOString(),
    deletedAt: item.deletedAt instanceof Date ? item.deletedAt.toISOString() : null,
    data: item.data !== null ? sanitizePayload(item.data) : null,
  };
  return dto;
}

/**
 * Maps a PullSyncChangesResult to the public response data DTO.
 */
export function toSyncPullResponseDataDto(result: PullSyncChangesResult): SyncPullResponseData {
  return {
    items: result.items.map(toSyncPullItemDto),
    nextCursor: result.nextCursor,
    hasMore: result.hasMore,
    serverTime: result.serverTime.toISOString(),
  };
}

/**
 * Maps a SyncStatusResult to the public SyncStatusData DTO.
 */
export function toSyncStatusDto(status: SyncStatusResult): SyncStatusData {
  return {
    serverTime: status.serverTime.toISOString(),
    openConflictCount: status.openConflictCount,
    lastAppliedAt: status.lastAppliedAt instanceof Date ? status.lastAppliedAt.toISOString() : null,
    serverSchemaVersion: status.serverSchemaVersion,
  };
}

/**
 * Maps an application SyncConflictRecord to the public SyncConflict DTO.
 * Strips ownerId, _id, __v, schemaVersion, and internal bookkeeping fields.
 */
export function toSyncConflictDto(record: SyncConflictRecord): SyncConflictDto {
  const dto: SyncConflictDto = {
    conflictId: record.conflictId,
    entityType: record.entityType,
    entityPublicId: record.entityPublicId,
    status: record.status,
    serverSnapshot: sanitizePayload(record.serverSnapshot),
    clientPayload: sanitizePayload(record.clientPayload),
    serverRevision: record.serverRevision,
    createdAt: record.createdAt.toISOString(),
  };

  if (record.baseRevision !== undefined) {
    dto.baseRevision = record.baseRevision;
  }
  if (record.deviceId !== undefined && record.deviceId.trim().length > 0) {
    dto.deviceId = record.deviceId;
  }
  if (record.resolvedAt instanceof Date) {
    dto.resolvedAt = record.resolvedAt.toISOString();
  } else {
    dto.resolvedAt = null;
  }
  if (record.resolution !== undefined) {
    dto.resolution = record.resolution;
  } else {
    dto.resolution = null;
  }

  return dto;
}
