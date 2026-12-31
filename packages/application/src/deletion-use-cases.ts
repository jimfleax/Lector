import {
  BACKUP_RETENTION_DISCLOSURE,
  computeDeletionJobState,
  createInitialDeletionSteps,
  type DeletionJobRecord,
  type DeletionStepName,
  type DeletionStepRecord,
  type DeletionStepStatus,
  getNextRunnableDeletionStep,
  LOCAL_CLEANUP_INSTRUCTIONS,
  type PublicId,
} from "@lector/domain";
import type {
  AccountDeletionExecutorPort,
  DeletionJobRepository,
  DeletionTokenPort,
} from "./deletion-ports.js";
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "./errors.js";
import type { Clock, IdGenerator } from "./ports.js";

/** Default lifetime for a single-purpose account deletion resume token (24 hours). */
export const DELETION_RESUME_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Extends {@link DeletionJobRepository} with atomic step claim and lease-fenced
 * step update methods used to prevent concurrent resumes from double-executing
 * or overwriting destructive steps.
 */
export interface DeletionJobRepositoryWithClaim extends DeletionJobRepository {
  claimStep?(
    publicId: PublicId,
    stepName: DeletionStepName,
    fromStatuses: readonly DeletionStepStatus[],
    now: Date,
  ): Promise<DeletionJobRecord | null>;
  updateStepIfClaimed?(
    publicId: PublicId,
    stepName: DeletionStepName,
    expectedAttempts: number,
    nextStep: DeletionStepRecord,
    now: Date,
  ): Promise<DeletionJobRecord | null>;
}

export interface StartAccountDeletionDeps {
  readonly jobs: DeletionJobRepositoryWithClaim;
  readonly executor: AccountDeletionExecutorPort;
  readonly tokens: DeletionTokenPort;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
}

export interface ResumeAccountDeletionDeps {
  readonly jobs: DeletionJobRepositoryWithClaim;
  readonly executor: AccountDeletionExecutorPort;
  readonly tokens: DeletionTokenPort;
  readonly clock: Clock;
}

export interface GetAccountDeletionStatusDeps {
  readonly jobs: DeletionJobRepository;
  readonly tokens: DeletionTokenPort;
  readonly clock: Clock;
}

export interface StartAccountDeletionInput {
  readonly confirmAccountDeletion: boolean;
  readonly confirmDeleteManagedDriveFiles?: boolean | undefined;
}

export interface DeletionAuthContext {
  readonly ownerId?: PublicId | undefined;
  readonly resumeToken?: string | undefined;
}

export type PublicDeletionJob = Omit<DeletionJobRecord, "resumeTokenHash">;

export interface AccountDeletionStatusResult {
  readonly job: PublicDeletionJob;
  readonly backupRetentionDisclosure: string;
  readonly localCleanupInstructions: readonly string[];
}

export interface NullableAccountDeletionStatusResult {
  readonly job: PublicDeletionJob | null;
  readonly backupRetentionDisclosure: string;
  readonly localCleanupInstructions: readonly string[];
}

export interface StartAccountDeletionResult extends AccountDeletionStatusResult {
  readonly deletionResumeToken: string;
}

function sanitizeDeletionJob(job: DeletionJobRecord): PublicDeletionJob {
  const { resumeTokenHash: _omitted, ...safe } = job;
  return safe;
}

function toSafeStepErrorCode(stepName: DeletionStepName, err: unknown): string {
  if (err instanceof AppError) {
    return err.code;
  }
  return `${stepName.toUpperCase()}_FAILED`;
}

function updateStep(
  steps: readonly DeletionStepRecord[],
  name: DeletionStepName,
  updater: (step: DeletionStepRecord) => DeletionStepRecord,
): readonly DeletionStepRecord[] {
  return steps.map((step) => (step.name === name ? updater(step) : step));
}

async function executeRunnableSteps(
  deps: {
    readonly jobs: DeletionJobRepositoryWithClaim;
    readonly executor: AccountDeletionExecutorPort;
    readonly clock: Clock;
  },
  initialJob: DeletionJobRecord,
): Promise<DeletionJobRecord> {
  let current = initialJob;

  while (true) {
    const nextStepName = getNextRunnableDeletionStep(current.steps);
    if (nextStepName === null) {
      break;
    }

    const startTime = deps.clock.now();
    let claimedAttempts: number | undefined;
    if (deps.jobs.claimStep !== undefined) {
      const claimed = await deps.jobs.claimStep(
        current.publicId,
        nextStepName,
        ["pending", "failed"],
        startTime,
      );
      if (claimed === null) {
        const latest = await deps.jobs.findByPublicId(current.publicId);
        return latest ?? current;
      }
      claimedAttempts = claimed.steps.find((s) => s.name === nextStepName)?.attempts;
      current = claimed;
    } else {
      const startedSteps = updateStep(current.steps, nextStepName, (step) => ({
        ...step,
        status: "in_progress",
        attempts: step.attempts + 1,
      }));

      current = await deps.jobs.update({
        ...current,
        steps: startedSteps,
        state: computeDeletionJobState(startedSteps),
        updatedAt: startTime,
      });
    }

    const persistFencedStep = async (
      nextStep: DeletionStepRecord,
      at: Date,
    ): Promise<DeletionJobRecord | null> => {
      if (claimedAttempts !== undefined && deps.jobs.updateStepIfClaimed !== undefined) {
        return deps.jobs.updateStepIfClaimed(
          current.publicId,
          nextStepName,
          claimedAttempts,
          nextStep,
          at,
        );
      }

      if (claimedAttempts !== undefined) {
        const latest = await deps.jobs.findByPublicId(current.publicId);
        const latestStep = latest?.steps.find((s) => s.name === nextStepName);
        if (
          latest === null ||
          latestStep === undefined ||
          latestStep.status !== "in_progress" ||
          latestStep.attempts !== claimedAttempts
        ) {
          return null;
        }
        const fencedSteps = updateStep(latest.steps, nextStepName, () => nextStep);
        const nextState = computeDeletionJobState(fencedSteps);
        return deps.jobs.update({
          ...latest,
          steps: fencedSteps,
          state: nextState,
          updatedAt: at,
          ...(nextState === "completed" ? { completedAt: at } : {}),
        });
      }

      const nextSteps = updateStep(current.steps, nextStepName, () => nextStep);
      const nextState = computeDeletionJobState(nextSteps);
      return deps.jobs.update({
        ...current,
        steps: nextSteps,
        state: nextState,
        updatedAt: at,
        ...(nextState === "completed" ? { completedAt: at } : {}),
      });
    };

    try {
      await deps.executor.runStep(nextStepName, current);
      const stepCompletedAt = deps.clock.now();
      const currentStep = current.steps.find((step) => step.name === nextStepName);
      const completedStep: DeletionStepRecord = {
        name: nextStepName,
        status: "completed",
        attempts: claimedAttempts ?? currentStep?.attempts ?? 1,
        completedAt: stepCompletedAt,
      };
      const updated = await persistFencedStep(completedStep, stepCompletedAt);
      if (updated === null) {
        const latest = await deps.jobs.findByPublicId(current.publicId);
        return latest ?? current;
      }
      current = updated;
    } catch (err) {
      const failedAt = deps.clock.now();
      const errorCode = toSafeStepErrorCode(nextStepName, err);
      const currentStep = current.steps.find((step) => step.name === nextStepName);
      const failedStep: DeletionStepRecord = {
        name: nextStepName,
        status: "failed",
        attempts: claimedAttempts ?? currentStep?.attempts ?? 1,
        lastErrorCode: errorCode,
      };
      const updated = await persistFencedStep(failedStep, failedAt);
      if (updated === null) {
        const latest = await deps.jobs.findByPublicId(current.publicId);
        return latest ?? current;
      }
      current = updated;
      break;
    }
  }

  return current;
}

async function resolveAuthorizedJob(
  deps: {
    readonly jobs: DeletionJobRepository;
    readonly tokens: DeletionTokenPort;
    readonly clock: Clock;
  },
  auth: DeletionAuthContext,
): Promise<DeletionJobRecord> {
  const ownerId = auth.ownerId !== undefined && auth.ownerId.length > 0 ? auth.ownerId : undefined;
  const resumeToken =
    auth.resumeToken !== undefined && auth.resumeToken.trim().length > 0
      ? auth.resumeToken.trim()
      : undefined;

  if (ownerId === undefined && resumeToken === undefined) {
    throw new UnauthorizedError("Please sign in or use your deletion recovery link to continue.");
  }

  if (resumeToken !== undefined) {
    const tokenHash = deps.tokens.hashToken(resumeToken);
    const tokenJob = await deps.jobs.findByResumeTokenHash(tokenHash);
    if (tokenJob === null) {
      throw new UnauthorizedError("This deletion recovery link isn't valid.");
    }
    if (
      tokenJob.resumeTokenExpiresAt !== undefined &&
      tokenJob.resumeTokenExpiresAt.getTime() <= deps.clock.now().getTime()
    ) {
      throw new UnauthorizedError("This deletion recovery link has expired. Please sign in to check status.");
    }
    if (ownerId !== undefined && tokenJob.accountId !== ownerId) {
      throw new ForbiddenError("This deletion recovery link doesn't match your account.");
    }
    return tokenJob;
  }

  const ownerJob = await deps.jobs.findLatestByAccount(ownerId as PublicId);
  if (ownerJob === null) {
    throw new NotFoundError("We couldn't find an account deletion request.");
  }
  return ownerJob;
}

export async function startAccountDeletion(
  deps: StartAccountDeletionDeps,
  ownerId: PublicId,
  input: StartAccountDeletionInput,
): Promise<StartAccountDeletionResult> {
  if (input.confirmAccountDeletion !== true) {
    throw new ValidationError("Please confirm that you want to delete your account.");
  }

  const existing = await deps.jobs.findLatestByAccount(ownerId);
  if (existing !== null && (existing.state === "pending" || existing.state === "in_progress")) {
    throw new ConflictError("An account deletion request is already in progress.");
  }

  const now = deps.clock.now();
  const deletionResumeToken = deps.tokens.generateToken();
  const resumeTokenHash = deps.tokens.hashToken(deletionResumeToken);
  const resumeTokenExpiresAt = new Date(now.getTime() + DELETION_RESUME_TOKEN_TTL_MS);

  const initialJob: DeletionJobRecord = {
    publicId: deps.idGenerator.generate(),
    accountId: ownerId,
    state: "pending",
    confirmDeleteManagedDriveFiles: Boolean(input.confirmDeleteManagedDriveFiles),
    steps: createInitialDeletionSteps(Boolean(input.confirmDeleteManagedDriveFiles)),
    resumeTokenHash,
    resumeTokenExpiresAt,
    createdAt: now,
    updatedAt: now,
  };

  const created = await deps.jobs.create(initialJob);

  try {
    await deps.executor.setUserDeleting(ownerId);
  } catch (err) {
    try {
      await deps.jobs.update({
        ...created,
        state: "failed",
        updatedAt: deps.clock.now(),
      });
    } catch {
      // Preserve the original setUserDeleting error so the caller can retry cleanly.
    }
    throw err;
  }

  const finalJob = await executeRunnableSteps(deps, created);

  return {
    job: sanitizeDeletionJob(finalJob),
    deletionResumeToken,
    backupRetentionDisclosure: BACKUP_RETENTION_DISCLOSURE,
    localCleanupInstructions: LOCAL_CLEANUP_INSTRUCTIONS,
  };
}

export async function resumeAccountDeletion(
  deps: ResumeAccountDeletionDeps,
  auth: DeletionAuthContext,
): Promise<AccountDeletionStatusResult> {
  const job = await resolveAuthorizedJob(deps, auth);

  if (job.state === "completed") {
    return {
      job: sanitizeDeletionJob(job),
      backupRetentionDisclosure: BACKUP_RETENTION_DISCLOSURE,
      localCleanupInstructions: LOCAL_CLEANUP_INSTRUCTIONS,
    };
  }

  const finalJob = await executeRunnableSteps(deps, job);

  return {
    job: sanitizeDeletionJob(finalJob),
    backupRetentionDisclosure: BACKUP_RETENTION_DISCLOSURE,
    localCleanupInstructions: LOCAL_CLEANUP_INSTRUCTIONS,
  };
}

export async function getAccountDeletionStatus(
  deps: GetAccountDeletionStatusDeps,
  auth: DeletionAuthContext,
): Promise<NullableAccountDeletionStatusResult> {
  const ownerId = auth.ownerId !== undefined && auth.ownerId.length > 0 ? auth.ownerId : undefined;
  const resumeToken =
    auth.resumeToken !== undefined && auth.resumeToken.trim().length > 0
      ? auth.resumeToken.trim()
      : undefined;

  if (ownerId === undefined && resumeToken === undefined) {
    throw new UnauthorizedError("Please sign in or use your deletion recovery link to continue.");
  }

  if (resumeToken === undefined) {
    const ownerJob = await deps.jobs.findLatestByAccount(ownerId as PublicId);
    return {
      job: ownerJob === null ? null : sanitizeDeletionJob(ownerJob),
      backupRetentionDisclosure: BACKUP_RETENTION_DISCLOSURE,
      localCleanupInstructions: LOCAL_CLEANUP_INSTRUCTIONS,
    };
  }

  const job = await resolveAuthorizedJob(deps, auth);
  return {
    job: sanitizeDeletionJob(job),
    backupRetentionDisclosure: BACKUP_RETENTION_DISCLOSURE,
    localCleanupInstructions: LOCAL_CLEANUP_INSTRUCTIONS,
  };
}
