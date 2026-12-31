export { migration0001IdentityIndexes } from "./0001_identity_indexes.js";
export { migration0002LibraryIndexes } from "./0002_library_indexes.js";
export { migration0003AnnotationsVocabActivityIndexes } from "./0003_annotations_vocab_activity_indexes.js";
export { migration0004SyncIndexes } from "./0004_sync_indexes.js";
export { migration0005DriveCredentialsIndexes } from "./0005_drive_credentials_indexes.js";
export { migration0006AiIndexes } from "./0006_ai_indexes.js";
export { migration0007Phase7Indexes } from "./0007_phase7_indexes.js";
export { migration0008OpenCatalogIndexes } from "./0008_open_catalog_indexes.js";
export { migration0009BookContentFingerprintIndex } from "./0009_book_content_fingerprint_index.js";
export { migration0010ReadingMetricsPreferences } from "./0010_reading_metrics_preferences.js";
export { migration0011DesktopAuthHandoffIndexes } from "./0011_desktop_auth_handoff_indexes.js";
export { migration0012CatalogReceiptsAndTombstoneIndexes } from "./0012_catalog_receipts_and_tombstone_indexes.js";
export { migration0013C2Indexes } from "./0013_c2_indexes.js";
export { computeMigrationChecksum } from "./checksum.js";
export { MIGRATIONS } from "./registry.js";
export {
  MigrationChecksumMismatchError,
  MigrationLockError,
  runMigrations,
} from "./runner.js";
export type {
  MigrationDefinition,
  MigrationRunOptions,
  MigrationRunResult,
  MongoDb,
} from "./types.js";
