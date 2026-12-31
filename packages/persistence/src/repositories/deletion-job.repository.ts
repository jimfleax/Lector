import {
  computeDeletionJobState,
  type DeletionJobRecord,
  type DeletionJobState,
  type DeletionStepName,
  type DeletionStepRecord,
  type DeletionStepStatus,
  type PublicId,
} from "@lector/domain";
import { DeletionJobModel, type DeletionJobDoc, type DeletionStepDoc } from "../models/index.js";
import { translatePersistenceError } from "./errors.js";

export interface DeletionJobUpdatePatch {
  readonly state?: DeletionJobState | undefined;
  readonly steps?: readonly DeletionStepRecord[] | undefined;
  readonly resumeTokenHash?: string | null | undefined;
  readonly resumeTokenExpiresAt?: Date | null | undefined;
  readonly completedAt?: Date | null | undefined;
  readonly updatedAt?: Date | undefined;
}

function toStepDoc(step: DeletionStepRecord): Record<string, unknown> {
  const doc: Record<string, unknown> = {
    name: step.name,
    status: step.status,
    attempts: step.attempts,
  };
  if (step.lastErrorCode !== undefined) {
    doc.lastErrorCode = step.lastErrorCode;
  }
  if (step.completedAt !== undefined) {
    doc.completedAt = step.completedAt;
  }
  return doc;
}

function toStepRecord(doc: DeletionStepDoc): DeletionStepRecord {
  const step: {
    name: DeletionStepName;
    status: DeletionStepStatus;
    attempts: number;
    lastErrorCode?: string;
    completedAt?: Date;
  } = {
    name: doc.name,
    status: doc.status,
    attempts: doc.attempts,
  };
  if (doc.lastErrorCode !== undefined) {
    step.lastErrorCode = doc.lastErrorCode;
  }
  if (doc.completedAt !== undefined) {
    step.completedAt = new Date(doc.completedAt.getTime());
  }
  return step;
}

export function toDeletionJobRecord(
  doc: Omit<DeletionJobDoc, "_id"> & { _id?: unknown; __v?: unknown },
): DeletionJobRecord {
  const record: {
    publicId: PublicId;
    accountId: PublicId;
    state: DeletionJobState;
    confirmDeleteManagedDriveFiles: boolean;
    steps: readonly DeletionStepRecord[];
    resumeTokenHash?: string;
    resumeTokenExpiresAt?: Date;
    createdAt: Date;
    updatedAt: Date;
    completedAt?: Date;
  } = {
    publicId: doc.publicId,
    accountId: doc.accountId,
    state: doc.state,
    confirmDeleteManagedDriveFiles: doc.confirmDeleteManagedDriveFiles,
    steps: doc.steps.map((step) => toStepRecord(step)),
    createdAt: new Date(doc.createdAt.getTime()),
    updatedAt: new Date(doc.updatedAt.getTime()),
  };
  if (doc.resumeTokenHash !== undefined) {
    record.resumeTokenHash = doc.resumeTokenHash;
  }
  if (doc.resumeTokenExpiresAt !== undefined) {
    record.resumeTokenExpiresAt = new Date(doc.resumeTokenExpiresAt.getTime());
  }
  if (doc.completedAt !== undefined) {
    record.completedAt = new Date(doc.completedAt.getTime());
  }
  return record;
}

export const DELETION_STEP_LEASE_MS = 15 * 60 * 1000;

export class MongoDeletionJobRepository {
  async create(job: DeletionJobRecord): Promise<DeletionJobRecord> {
    const payload: Record<string, unknown> = {
      publicId: job.publicId,
      accountId: job.accountId,
      state: job.state,
      confirmDeleteManagedDriveFiles: job.confirmDeleteManagedDriveFiles,
      steps: job.steps.map((step) => toStepDoc(step)),
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
    };
    if (job.resumeTokenHash !== undefined) {
      payload.resumeTokenHash = job.resumeTokenHash;
    }
    if (job.resumeTokenExpiresAt !== undefined) {
      payload.resumeTokenExpiresAt = job.resumeTokenExpiresAt;
    }
    if (job.completedAt !== undefined) {
      payload.completedAt = job.completedAt;
    }

    try {
      const created = await DeletionJobModel.create(payload);
      return toDeletionJobRecord(created.toObject());
    } catch (error) {
      translatePersistenceError(
        error,
        "An active deletion job already exists for this account or publicId",
      );
    }
  }

  async update(
    publicId: PublicId,
    patch: DeletionJobUpdatePatch,
  ): Promise<DeletionJobRecord | null> {
    const setFields: Record<string, unknown> = {};
    const unsetFields: Record<string, 1> = {};

    if (patch.state !== undefined) {
      setFields.state = patch.state;
    }
    if (patch.steps !== undefined) {
      setFields.steps = patch.steps.map((step) => toStepDoc(step));
    }
    if (patch.updatedAt !== undefined) {
      setFields.updatedAt = patch.updatedAt;
    }
    if (patch.resumeTokenHash === null) {
      unsetFields.resumeTokenHash = 1;
    } else if (patch.resumeTokenHash !== undefined) {
      setFields.resumeTokenHash = patch.resumeTokenHash;
    }
    if (patch.resumeTokenExpiresAt === null) {
      unsetFields.resumeTokenExpiresAt = 1;
    } else if (patch.resumeTokenExpiresAt !== undefined) {
      setFields.resumeTokenExpiresAt = patch.resumeTokenExpiresAt;
    }
    if (patch.completedAt === null) {
      unsetFields.completedAt = 1;
    } else if (patch.completedAt !== undefined) {
      setFields.completedAt = patch.completedAt;
    }

    const updateDoc: Record<string, unknown> = {};
    if (Object.keys(setFields).length > 0) {
      updateDoc.$set = setFields;
    }
    if (Object.keys(unsetFields).length > 0) {
      updateDoc.$unset = unsetFields;
    }
    if (Object.keys(updateDoc).length === 0) {
      return this.findByPublicId(publicId);
    }

    const updated = await DeletionJobModel.findOneAndUpdate({ publicId }, updateDoc, {
      returnDocument: "after",
      runValidators: true,
    })
      .lean<DeletionJobDoc>()
      .exec();
    return updated === null ? null : toDeletionJobRecord(updated);
  }

  async claimStep(
    publicId: PublicId,
    stepName: DeletionStepName,
    fromStatuses: readonly DeletionStepStatus[],
    now: Date,
    staleBefore: Date = new Date(now.getTime() - DELETION_STEP_LEASE_MS),
  ): Promise<DeletionJobRecord | null> {
    if (fromStatuses.length === 0) {
      return null;
    }

    const update = {
      $set: {
        "steps.$.status": "in_progress",
        state: "in_progress",
        updatedAt: now,
      },
      $inc: { "steps.$.attempts": 1 },
      $unset: { "steps.$.lastErrorCode": 1 },
    };
    const options = {
      returnDocument: "after" as const,
      runValidators: true,
    };

    const claimed = await DeletionJobModel.findOneAndUpdate(
      {
        publicId,
        steps: { $elemMatch: { name: stepName, status: { $in: [...fromStatuses] } } },
      },
      update,
      options,
    )
      .lean<DeletionJobDoc>()
      .exec();
    if (claimed !== null) {
      return toDeletionJobRecord(claimed);
    }

    const reclaimed = await DeletionJobModel.findOneAndUpdate(
      {
        publicId,
        updatedAt: { $lte: staleBefore },
        steps: { $elemMatch: { name: stepName, status: "in_progress" } },
      },
      update,
      options,
    )
      .lean<DeletionJobDoc>()
      .exec();
    return reclaimed === null ? null : toDeletionJobRecord(reclaimed);
  }

  /**
   * Atomically updates a claimed step only if this worker still holds its lease
   * (`status === "in_progress"` and `attempts === expectedAttempts`).
   * Returns `null` if the step was already reclaimed or updated by another worker.
   */
  async updateStepIfClaimed(
    publicId: PublicId,
    stepName: DeletionStepName,
    expectedAttempts: number,
    nextStep: DeletionStepRecord,
    now: Date,
  ): Promise<DeletionJobRecord | null> {
    const setFields: Record<string, unknown> = {
      "steps.$.status": nextStep.status,
      updatedAt: now,
    };
    const unsetFields: Record<string, 1> = {};

    if (nextStep.completedAt !== undefined) {
      setFields["steps.$.completedAt"] = nextStep.completedAt;
    } else {
      unsetFields["steps.$.completedAt"] = 1;
    }
    if (nextStep.lastErrorCode !== undefined) {
      setFields["steps.$.lastErrorCode"] = nextStep.lastErrorCode;
    } else {
      unsetFields["steps.$.lastErrorCode"] = 1;
    }
    if (nextStep.status === "failed") {
      setFields.state = "failed";
    }

    const updateDoc: Record<string, unknown> = { $set: setFields };
    if (Object.keys(unsetFields).length > 0) {
      updateDoc.$unset = unsetFields;
    }

    const updated = await DeletionJobModel.findOneAndUpdate(
      {
        publicId,
        steps: {
          $elemMatch: {
            name: stepName,
            status: "in_progress",
            attempts: expectedAttempts,
          },
        },
      },
      updateDoc,
      { returnDocument: "after", runValidators: true },
    )
      .lean<DeletionJobDoc>()
      .exec();
    if (updated === null) {
      return null;
    }

    const record = toDeletionJobRecord(updated);
    const nextState = computeDeletionJobState(record.steps);
    if (
      nextState === "completed" &&
      (record.state !== "completed" || record.completedAt === undefined)
    ) {
      const finalized = await DeletionJobModel.findOneAndUpdate(
        {
          publicId,
          steps: {
            $not: {
              $elemMatch: { status: { $in: ["pending", "in_progress", "failed"] } },
            },
          },
        },
        {
          $set: {
            state: "completed",
            completedAt: nextStep.completedAt ?? now,
            updatedAt: now,
          },
        },
        { returnDocument: "after", runValidators: true },
      )
        .lean<DeletionJobDoc>()
        .exec();
      return finalized === null ? record : toDeletionJobRecord(finalized);
    }

    if (nextState === "in_progress" && record.state !== "in_progress") {
      const transitioned = await DeletionJobModel.findOneAndUpdate(
        {
          publicId,
          state: { $ne: "completed" },
          steps: { $not: { $elemMatch: { status: "failed" } } },
        },
        {
          $set: {
            state: "in_progress",
            updatedAt: now,
          },
        },
        { returnDocument: "after", runValidators: true },
      )
        .lean<DeletionJobDoc>()
        .exec();
      return transitioned === null ? record : toDeletionJobRecord(transitioned);
    }

    return record;
  }

  async findLatestByAccount(accountId: PublicId): Promise<DeletionJobRecord | null> {
    const doc = await DeletionJobModel.findOne({ accountId })
      .sort({ createdAt: -1 })
      .lean<DeletionJobDoc>()
      .exec();
    return doc === null ? null : toDeletionJobRecord(doc);
  }

  async findByPublicId(publicId: PublicId): Promise<DeletionJobRecord | null> {
    const doc = await DeletionJobModel.findOne({ publicId }).lean<DeletionJobDoc>().exec();
    return doc === null ? null : toDeletionJobRecord(doc);
  }

  async findByResumeTokenHash(resumeTokenHash: string): Promise<DeletionJobRecord | null> {
    if (resumeTokenHash.trim().length === 0) {
      return null;
    }
    const doc = await DeletionJobModel.findOne({ resumeTokenHash }).lean<DeletionJobDoc>().exec();
    return doc === null ? null : toDeletionJobRecord(doc);
  }
}
