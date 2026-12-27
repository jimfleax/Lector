import type mongoose from "mongoose";

export type MongoDb = NonNullable<mongoose.Connection["db"]>;

export interface MigrationDefinition {
  readonly id: string;
  readonly checksumSource: string;
  up(db: MongoDb): Promise<void>;
  verify(db: MongoDb): Promise<void>;
}

export interface MigrationRunOptions {
  readonly db?: MongoDb | undefined;
  readonly migrations?: readonly MigrationDefinition[] | undefined;
  readonly operatorRef?: string | undefined;
  readonly lockId?: string | undefined;
  readonly lockTtlMs?: number | undefined;
  readonly now?: (() => Date) | undefined;
}

export interface MigrationRunResult {
  readonly applied: readonly string[];
  readonly skipped: readonly string[];
}
