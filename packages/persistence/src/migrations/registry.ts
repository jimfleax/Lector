import { migration0001IdentityIndexes } from "./0001_identity_indexes.js";
import { migration0002LibraryIndexes } from "./0002_library_indexes.js";
import { migration0003AnnotationsVocabActivityIndexes } from "./0003_annotations_vocab_activity_indexes.js";
import { migration0004SyncIndexes } from "./0004_sync_indexes.js";
import { migration0005DriveCredentialsIndexes } from "./0005_drive_credentials_indexes.js";
import { migration0006AiIndexes } from "./0006_ai_indexes.js";
import { migration0007Phase7Indexes } from "./0007_phase7_indexes.js";
import { migration0008OpenCatalogIndexes } from "./0008_open_catalog_indexes.js";
import { migration0009BookContentFingerprintIndex } from "./0009_book_content_fingerprint_index.js";
import { migration0010ReadingMetricsPreferences } from "./0010_reading_metrics_preferences.js";
import { migration0011DesktopAuthHandoffIndexes } from "./0011_desktop_auth_handoff_indexes.js";
import { migration0012CatalogReceiptsAndTombstoneIndexes } from "./0012_catalog_receipts_and_tombstone_indexes.js";
import { migration0013C2Indexes } from "./0013_c2_indexes.js";
import type { MigrationDefinition } from "./types.js";

export const MIGRATIONS: readonly MigrationDefinition[] = [
  migration0001IdentityIndexes,
  migration0002LibraryIndexes,
  migration0003AnnotationsVocabActivityIndexes,
  migration0004SyncIndexes,
  migration0005DriveCredentialsIndexes,
  migration0006AiIndexes,
  migration0007Phase7Indexes,
  migration0008OpenCatalogIndexes,
  migration0009BookContentFingerprintIndex,
  migration0010ReadingMetricsPreferences,
  migration0011DesktopAuthHandoffIndexes,
  migration0012CatalogReceiptsAndTombstoneIndexes,
  migration0013C2Indexes,
];
