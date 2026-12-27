/**
 * @lector/domain — Resumable account deletion step state machine (R-26, ADR 0015).
 *
 * RULE: Pure domain module — zero node, framework, database, or browser imports.
 */

import type { PublicId } from "./library.js";

export const DELETION_STEPS = [
  "sessions",
  "ai_private_cache",
  "sync_state",
  "user_data",
  "drive_revoke",
  "drive_managed_files",
  "identity_and_user",
] as const;

export type DeletionStepName = (typeof DELETION_STEPS)[number];

export const DELETION_JOB_STATES = ["pending", "in_progress", "completed", "failed"] as const;
export type DeletionJobState = (typeof DELETION_JOB_STATES)[number];

export const DELETION_STEP_STATUSES = [
  "pending",
  "in_progress",
  "completed",
  "failed",
  "skipped",
] as const;
export type DeletionStepStatus = (typeof DELETION_STEP_STATUSES)[number];

export interface DeletionStepRecord {
  readonly name: DeletionStepName;
  readonly status: DeletionStepStatus;
  readonly attempts: number;
  readonly lastErrorCode?: string | undefined;
  readonly completedAt?: Date | undefined;
}

export interface DeletionJobRecord {
  readonly publicId: PublicId;
  readonly accountId: PublicId;
  readonly state: DeletionJobState;
  readonly confirmDeleteManagedDriveFiles: boolean;
  readonly steps: readonly DeletionStepRecord[];
  readonly resumeTokenHash?: string | undefined;
  readonly resumeTokenExpiresAt?: Date | undefined;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly completedAt?: Date | undefined;
}

export const BACKUP_RETENTION_DISCLOSURE =
  "Active Lector records are deleted as each step completes. Encrypted database backups may retain snapshots of recently deleted metadata until automatic backup expiry (up to 30 days, aligned with RPO/RTO policy), after which they are overwritten or purged. Local original files imported from your device are never deleted by Lector." as const;

export const LOCAL_CLEANUP_INSTRUCTIONS = [
  "Clear Lector's local browser storage (IndexedDB and OPFS cache) on each device you used.",
  "Revoke Lector access in your Google Account security settings if offline Drive revocation could not complete.",
  "Original book files stored on your desktop or local filesystem are preserved and will not be deleted automatically.",
] as const;

const ALLOWED_STEP_TRANSITIONS: Readonly<
  Record<DeletionStepStatus, readonly DeletionStepStatus[]>
> = {
  pending: ["in_progress", "skipped"],
  in_progress: ["completed", "failed", "skipped"],
  failed: ["in_progress", "skipped"],
  completed: [],
  skipped: [],
};

export function createInitialDeletionSteps(
  confirmDeleteManagedDriveFiles: boolean,
): readonly DeletionStepRecord[] {
  return DELETION_STEPS.map((name) => ({
    name,
    status:
      name === "drive_managed_files" && !confirmDeleteManagedDriveFiles ? "skipped" : "pending",
    attempts: 0,
  }));
}

export function canTransitionDeletionStepStatus(
  from: DeletionStepStatus,
  to: DeletionStepStatus,
): boolean {
  return ALLOWED_STEP_TRANSITIONS[from].includes(to);
}

export function getNextRunnableDeletionStep(
  steps: readonly DeletionStepRecord[],
): DeletionStepName | null {
  const byName = new Map(steps.map((step) => [step.name, step]));
  for (const name of DELETION_STEPS) {
    const step = byName.get(name);
    if (!step) return name;
    if (step.status === "pending" || step.status === "failed" || step.status === "in_progress") {
      return name;
    }
  }
  return null;
}

export function computeDeletionJobState(steps: readonly DeletionStepRecord[]): DeletionJobState {
  if (steps.some((step) => step.status === "failed")) {
    return "failed";
  }
  const allTerminal = steps.every(
    (step) => step.status === "completed" || step.status === "skipped",
  );
  if (allTerminal) {
    return "completed";
  }
  const anyStarted = steps.some(
    (step) => step.status === "in_progress" || step.status === "completed",
  );
  return anyStarted ? "in_progress" : "pending";
}
