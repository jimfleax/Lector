/**
 * @lector/platform-web — Pure offline storage retention & eviction policy planner.
 *
 * Rules:
 * - Books with `status === "reading"` and any IDs in `protectedBookIds` (e.g., active
 *   reader book or in-flight transfer) are NEVER evicted automatically.
 * - Non-reading cached books older than `retentionDays` are evicted with reason `"age"`.
 *   By default, local-only books (no Drive backup) are protected from silent age eviction.
 * - When storage quota is insufficient for `requiredBytes + safetyMarginBytes`, remaining
 *   non-reading cached books are evicted LRU (oldest `lastOpenedAt` first, cloud-backed
 *   first) with reason `"quota"`.
 */

import type { BinaryMetaRecord } from "./idb-store.js";
import { DEFAULT_QUOTA_SAFETY_MARGIN_BYTES } from "./opfs-binary-store.js";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type RetentionDays = 3 | 7 | 14 | 30;

export interface RetentionBookState {
  readonly publicId: string;
  readonly status: "want_to_read" | "reading" | "finished" | "archived";
  readonly hasCloudBackup: boolean;
}

export interface RetentionPolicyInput {
  readonly metaRecords: readonly BinaryMetaRecord[];
  readonly booksById: ReadonlyMap<string, RetentionBookState>;
  readonly retentionDays: RetentionDays;
  readonly nowMs: number;
  readonly protectedBookIds?: ReadonlySet<string> | undefined;
  readonly requiredBytes?: number | undefined;
  readonly availableBytes?: number | null | undefined;
  readonly safetyMarginBytes?: number | undefined;
  /** Default true: skip age-based eviction for books with no cloud backup. */
  readonly protectLocalOnlyFromAgeEviction?: boolean | undefined;
}

export interface EvictionCandidate {
  readonly publicId: string;
  readonly reason: "age" | "quota";
  readonly sizeBytes: number;
  readonly lastOpenedMs: number;
}

export interface RetentionPolicyResult {
  readonly evictions: readonly EvictionCandidate[];
  readonly reclaimedBytes: number;
  readonly quotaSatisfied: boolean;
}

function resolveLastOpenedMs(record: BinaryMetaRecord): number {
  const raw = record.lastOpenedAt ?? record.verifiedAt ?? record.updatedAt;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function planOfflineEvictions(input: RetentionPolicyInput): RetentionPolicyResult {
  const {
    metaRecords,
    booksById,
    retentionDays,
    nowMs,
    protectedBookIds,
    requiredBytes = 0,
    availableBytes = null,
    safetyMarginBytes = DEFAULT_QUOTA_SAFETY_MARGIN_BYTES,
    protectLocalOnlyFromAgeEviction = true,
  } = input;

  const maxAgeMs = retentionDays * MS_PER_DAY;
  const evictions: EvictionCandidate[] = [];
  const evictedIds = new Set<string>();
  const remainingQuotaCandidates: Array<{
    readonly publicId: string;
    readonly sizeBytes: number;
    readonly lastOpenedMs: number;
    readonly hasCloudBackup: boolean;
  }> = [];

  let reclaimedBytes = 0;

  for (const record of metaRecords) {
    if (record.status !== "downloaded") {
      continue;
    }
    if (protectedBookIds?.has(record.publicId)) {
      continue;
    }
    const book = booksById.get(record.publicId);
    // Currently-reading books must stay stored and loaded locally.
    if (book?.status === "reading") {
      continue;
    }

    const sizeBytes = Math.max(0, record.sizeBytes ?? 0);
    const lastOpenedMs = resolveLastOpenedMs(record);
    const hasCloudBackup = book?.hasCloudBackup ?? false;
    const isStale = nowMs - lastOpenedMs > maxAgeMs;

    if (isStale && (!protectLocalOnlyFromAgeEviction || hasCloudBackup)) {
      evictions.push({
        publicId: record.publicId,
        reason: "age",
        sizeBytes,
        lastOpenedMs,
      });
      evictedIds.add(record.publicId);
      reclaimedBytes += sizeBytes;
      continue;
    }

    remainingQuotaCandidates.push({
      publicId: record.publicId,
      sizeBytes,
      lastOpenedMs,
      hasCloudBackup,
    });
  }

  const targetAvailable = requiredBytes + safetyMarginBytes;
  if (availableBytes === null) {
    return {
      evictions,
      reclaimedBytes,
      quotaSatisfied: true,
    };
  }

  let projectedAvailable = availableBytes + reclaimedBytes;
  if (projectedAvailable >= targetAvailable) {
    return {
      evictions,
      reclaimedBytes,
      quotaSatisfied: true,
    };
  }

  // Prefer evicting cloud-backed books first, then oldest lastOpenedAt (LRU).
  remainingQuotaCandidates.sort((a, b) => {
    if (a.hasCloudBackup !== b.hasCloudBackup) {
      return a.hasCloudBackup ? -1 : 1;
    }
    return a.lastOpenedMs - b.lastOpenedMs;
  });

  for (const candidate of remainingQuotaCandidates) {
    if (projectedAvailable >= targetAvailable) {
      break;
    }
    if (evictedIds.has(candidate.publicId)) {
      continue;
    }
    evictions.push({
      publicId: candidate.publicId,
      reason: "quota",
      sizeBytes: candidate.sizeBytes,
      lastOpenedMs: candidate.lastOpenedMs,
    });
    evictedIds.add(candidate.publicId);
    reclaimedBytes += candidate.sizeBytes;
    projectedAvailable += candidate.sizeBytes;
  }

  return {
    evictions,
    reclaimedBytes,
    quotaSatisfied: projectedAvailable >= targetAvailable,
  };
}
