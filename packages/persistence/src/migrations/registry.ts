import { migration0001IdentityIndexes } from "./0001_identity_indexes.js";
import type { MigrationDefinition } from "./types.js";

export const MIGRATIONS: readonly MigrationDefinition[] = [migration0001IdentityIndexes];
