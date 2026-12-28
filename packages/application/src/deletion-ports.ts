import type { DeletionJobRecord, DeletionStepName, PublicId } from "@lector/domain";

export interface DeletionJobRepository {
  create(job: DeletionJobRecord): Promise<DeletionJobRecord>;
  findLatestByAccount(accountId: PublicId): Promise<DeletionJobRecord | null>;
  findByPublicId(publicId: PublicId): Promise<DeletionJobRecord | null>;
  findByResumeTokenHash(tokenHash: string): Promise<DeletionJobRecord | null>;
  update(job: DeletionJobRecord): Promise<DeletionJobRecord>;
}

export interface AccountDeletionExecutorPort {
  setUserDeleting(accountId: PublicId): Promise<void>;
  runStep(step: DeletionStepName, job: DeletionJobRecord): Promise<void>;
}

export interface DeletionTokenPort {
  generateToken(): string;
  hashToken(raw: string): string;
}
