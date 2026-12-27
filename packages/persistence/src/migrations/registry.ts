import { migration0001IdentityIndexes } from "./0001_identity_indexes.js";
import { migration0002LibraryIndexes } from "./0002_library_indexes.js";
import type { MigrationDefinition } from "./types.js";

export const MIGRATIONS: readonly MigrationDefinition[] = [
  migration0001IdentityIndexes,
  migration0002LibraryIndexes,
];
