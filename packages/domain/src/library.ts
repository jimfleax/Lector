/**
 * @lector/domain — Library, collections, reading progress, and format capability models.
 *
 * RULE: Pure domain module — zero node, framework, database, browser, or app imports.
 */

/** Opaque public resource identifier (UUID v4 string). */
export type PublicId = string;

export type BookFormat = "epub" | "pdf" | "txt" | "html";

export type ReadingStatus = "want_to_read" | "reading" | "finished" | "archived";

export type ThemePreference = "light" | "dark" | "system";

export type BookSourceKind = "google_drive" | "desktop_local" | "web_upload";

export interface BookSource {
  readonly kind: BookSourceKind;
  readonly deviceId?: string | undefined;
  readonly driveFileId?: string | undefined;
  readonly driveRevisionId?: string | undefined;
  readonly isLectorManaged?: boolean | undefined;
  readonly importedAt: Date;
}

export interface BookCover {
  readonly source: string;
  readonly driveFileId?: string | undefined;
}

export interface BookRecord {
  readonly publicId: PublicId;
  readonly ownerId: PublicId;
  readonly title: string;
  readonly authors: readonly string[];
  readonly description?: string | undefined;
  readonly language?: string | undefined;
  readonly format: BookFormat;
  readonly originalFileName?: string | undefined;
  readonly fileSizeBytes?: number | undefined;
  readonly contentFingerprint?: string | undefined;
  readonly cover?: BookCover | undefined;
  readonly sources: readonly BookSource[];
  readonly sourceType?: "upload" | "drive_picker" | "open_catalog" | undefined;
  readonly catalogProvenance?:
    | {
        readonly catalogId: string;
        readonly source: "gutenberg" | "doab" | "openlibrary_ia" | "wikisource" | "arxiv";
        readonly externalId: string;
        readonly assetId: string;
        readonly licenseStatus: "public_domain" | "open_access";
        readonly attributionUrl: string;
        readonly originalFilename: string;
        readonly sha256: string;
        readonly importedAt: string;
      }
    | undefined;
  readonly status: ReadingStatus;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly deletedAt?: Date | null | undefined;
  readonly revision?: number | undefined;
  readonly schemaVersion: number;
}

export type EpubLayoutPreference = "paginated" | "scroll";

export const PROGRESS_DISPLAY_METRICS = [
  "percentage",
  "location",
  "time-left-in-chapter",
  "time-left-in-book",
  "page",
] as const;

export type ProgressDisplayMetric = (typeof PROGRESS_DISPLAY_METRICS)[number];

export const DEFAULT_PROGRESS_DISPLAY_METRIC: ProgressDisplayMetric = "percentage";

export const MIN_READING_SPEED_WPM = 60;
export const MAX_READING_SPEED_WPM = 900;
export const MAX_READING_SPEED_SAMPLES = 20;

export function isProgressDisplayMetric(value: unknown): value is ProgressDisplayMetric {
  return (
    typeof value === "string" && (PROGRESS_DISPLAY_METRICS as readonly string[]).includes(value)
  );
}

export function isValidReadingSpeedWpm(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= MIN_READING_SPEED_WPM &&
    value <= MAX_READING_SPEED_WPM
  );
}

export interface BookReadingSpeed {
  readonly emaWpm: number | null;
  readonly recentWpms: readonly number[];
  readonly sampleCount: number;
  readonly globalBaselineWpm: number | null;
  readonly updatedAt: Date;
}

export interface BookPreferencesRecord {
  readonly ownerId: PublicId;
  readonly bookId: PublicId;
  readonly format: BookFormat;
  readonly epubLayout?: EpubLayoutPreference | undefined;
  readonly fontFamily?: string | undefined;
  readonly fontSize?: number | undefined;
  readonly lineHeight?: number | undefined;
  readonly margins?: number | undefined;
  readonly theme?: ThemePreference | undefined;
  readonly pdfZoom?: number | undefined;
  readonly pdfPageFit?: "width" | "page" | "custom" | undefined;
  readonly readingSpeed?: BookReadingSpeed | null | undefined;
  readonly updatedAt: Date;
}

export interface CollectionRecord {
  readonly publicId: PublicId;
  readonly ownerId: PublicId;
  readonly name: string;
  readonly description?: string | undefined;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly deletedAt?: Date | null | undefined;
  readonly revision?: number | undefined;
  readonly schemaVersion: number;
}

export interface CollectionMembershipRecord {
  readonly ownerId: PublicId;
  readonly collectionId: PublicId;
  readonly bookId: PublicId;
  readonly order?: number | undefined;
  readonly addedAt: Date;
}

export interface ReadingProgressRecord {
  readonly ownerId: PublicId;
  readonly bookId: PublicId;
  readonly format: BookFormat;
  readonly progress: number;
  readonly location?: Readonly<Record<string, unknown>> | undefined;
  readonly lastReadAt: Date;
  readonly sourceDeviceId?: string | undefined;
  readonly revision: number;
  readonly updatedAt: Date;
  readonly schemaVersion: number;
}

export type FormatTier = "supported" | "upcoming" | "deferred";

export type AllKnownBookFormat =
  "epub" | "pdf" | "txt" | "html" | "docx" | "rtf" | "fb2" | "mobi" | "azw3" | "cbz";

export interface FormatCapability {
  readonly format: AllKnownBookFormat;
  readonly tier: FormatTier;
  readonly reflowable: boolean;
  readonly pagination: boolean;
  readonly fontAdjustment: boolean;
  readonly themeAdjustment: boolean;
  readonly textSelection: boolean;
  readonly zoom: boolean;
  readonly toc: boolean;
}

export const FORMAT_TIERS: Readonly<Record<AllKnownBookFormat, FormatTier>> = {
  epub: "supported",
  pdf: "supported",
  txt: "supported",
  html: "supported",
  docx: "upcoming",
  rtf: "upcoming",
  fb2: "upcoming",
  mobi: "upcoming",
  azw3: "upcoming",
  cbz: "deferred",
};

const UNSUPPORTED_CAPABILITIES = {
  reflowable: false,
  pagination: false,
  fontAdjustment: false,
  themeAdjustment: false,
  textSelection: false,
  zoom: false,
  toc: false,
} as const;

export const FORMAT_CAPABILITIES: Readonly<Record<AllKnownBookFormat, FormatCapability>> = {
  epub: {
    format: "epub",
    tier: "supported",
    reflowable: true,
    pagination: true,
    fontAdjustment: true,
    themeAdjustment: true,
    textSelection: true,
    zoom: false,
    toc: true,
  },
  pdf: {
    format: "pdf",
    tier: "supported",
    reflowable: false,
    pagination: true,
    fontAdjustment: false,
    themeAdjustment: true,
    textSelection: true,
    zoom: true,
    toc: true,
  },
  txt: {
    format: "txt",
    tier: "supported",
    reflowable: true,
    pagination: false,
    fontAdjustment: true,
    themeAdjustment: true,
    textSelection: true,
    zoom: false,
    toc: false,
  },
  html: {
    format: "html",
    tier: "supported",
    reflowable: true,
    pagination: false,
    fontAdjustment: true,
    themeAdjustment: true,
    textSelection: true,
    zoom: false,
    toc: false,
  },
  docx: { format: "docx", tier: "upcoming", ...UNSUPPORTED_CAPABILITIES },
  rtf: { format: "rtf", tier: "upcoming", ...UNSUPPORTED_CAPABILITIES },
  fb2: { format: "fb2", tier: "upcoming", ...UNSUPPORTED_CAPABILITIES },
  mobi: { format: "mobi", tier: "upcoming", ...UNSUPPORTED_CAPABILITIES },
  azw3: { format: "azw3", tier: "upcoming", ...UNSUPPORTED_CAPABILITIES },
  cbz: { format: "cbz", tier: "deferred", ...UNSUPPORTED_CAPABILITIES },
};

export const MAX_BOOK_TITLE_LENGTH = 500;
export const MAX_ORIGINAL_FILENAME_LENGTH = 255;

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;

/**
 * Validates and normalizes a SHA-256 content fingerprint to lowercase hex.
 * Returns null if the input is not a valid 64-character hexadecimal digest.
 */
export function normalizeContentFingerprint(value: string | undefined | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!SHA256_HEX_REGEX.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function isSupportedFormat(fmt: string): fmt is BookFormat {
  return fmt === "epub" || fmt === "pdf" || fmt === "txt" || fmt === "html";
}

export type ValidationResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };

export function validateBookTitle(title: string): ValidationResult<string> {
  if (hasControlChars(title)) {
    return { ok: false, reason: "Title must not contain control characters" };
  }
  const trimmed = title.trim();
  if (trimmed.length === 0) {
    return { ok: false, reason: "Title must not be empty" };
  }
  if (trimmed.length > MAX_BOOK_TITLE_LENGTH) {
    return {
      ok: false,
      reason: `Title must not exceed ${MAX_BOOK_TITLE_LENGTH} characters`,
    };
  }
  return { ok: true, value: trimmed };
}

export function sanitizeOriginalFilename(name: string): string | null {
  if (hasControlChars(name)) return null;

  const segments = name.split(/[/\\]/);
  if (segments.some((segment) => segment === "..")) return null;

  const rawBase = segments[segments.length - 1] ?? "";
  const trimmed = rawBase.trim();
  if (trimmed.length === 0 || trimmed === "." || trimmed === "..") return null;

  if (trimmed.length <= MAX_ORIGINAL_FILENAME_LENGTH) {
    return trimmed;
  }

  const lastDot = trimmed.lastIndexOf(".");
  if (lastDot > 0 && trimmed.length - lastDot <= 16) {
    const ext = trimmed.slice(lastDot);
    const stem = trimmed.slice(0, MAX_ORIGINAL_FILENAME_LENGTH - ext.length);
    return stem.length > 0 ? `${stem}${ext}` : trimmed.slice(0, MAX_ORIGINAL_FILENAME_LENGTH);
  }
  return trimmed.slice(0, MAX_ORIGINAL_FILENAME_LENGTH);
}

/**
 * Determines whether an incoming reading progress update should replace the existing record.
 * Uses server timestamp and monotonic revision tie-breaker — never trusts arbitrary client clocks.
 */
export function shouldAdvanceProgress(
  existing: Pick<ReadingProgressRecord, "revision" | "updatedAt"> | null | undefined,
  incoming: Pick<ReadingProgressRecord, "revision" | "lastReadAt">,
  serverNow: Date,
): boolean {
  const serverNowMs = serverNow.getTime();
  if (!Number.isFinite(serverNowMs)) return false;
  if (!Number.isInteger(incoming.revision) || incoming.revision < 0) return false;

  if (existing === null || existing === undefined) return true;

  const existingUpdatedMs = existing.updatedAt.getTime();
  if (!Number.isFinite(existingUpdatedMs)) {
    return incoming.revision >= existing.revision;
  }

  if (serverNowMs < existingUpdatedMs) return false;
  if (incoming.revision < existing.revision) return false;
  if (incoming.revision > existing.revision) return true;

  return serverNowMs > existingUpdatedMs;
}
