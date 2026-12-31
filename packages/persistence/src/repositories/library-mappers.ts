import { MAX_CURSOR_LENGTH, ValidationError } from "@lector/application";
import type {
  BookCover,
  BookPreferencesRecord,
  BookRecord,
  BookSource,
  CatalogProvenance,
  CollectionMembershipRecord,
  CollectionRecord,
  PublicId,
  ReadingProgressRecord,
} from "@lector/domain";
import type {
  BookCatalogProvenanceDoc,
  BookCoverDoc,
  BookDoc,
  BookPreferencesDoc,
  BookSourceDoc,
  CollectionDoc,
  CollectionMembershipDoc,
  ReadingProgressDoc,
} from "../models/index.js";

export interface DecodedCursor {
  readonly updatedAt: Date;
  readonly publicId: PublicId;
}

export function encodeCursor(updatedAt: Date, publicId: PublicId): string {
  const payload = JSON.stringify({
    updatedAt: updatedAt.toISOString(),
    publicId,
  });
  return Buffer.from(payload, "utf8").toString("base64url");
}

export function decodeCursor(cursor: string): DecodedCursor {
  if (
    typeof cursor !== "string" ||
    cursor.trim().length === 0 ||
    cursor.length > MAX_CURSOR_LENGTH
  ) {
    throw new ValidationError("Invalid pagination cursor");
  }
  let parsed: unknown;
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    parsed = JSON.parse(raw);
  } catch {
    throw new ValidationError("Invalid pagination cursor");
  }

  if (typeof parsed !== "object" || parsed === null) {
    throw new ValidationError("Invalid pagination cursor");
  }

  const candidate = parsed as { updatedAt?: unknown; publicId?: unknown };
  if (
    typeof candidate.updatedAt !== "string" ||
    typeof candidate.publicId !== "string" ||
    candidate.publicId.length === 0
  ) {
    throw new ValidationError("Invalid pagination cursor");
  }

  const updatedAt = new Date(candidate.updatedAt);
  if (!Number.isFinite(updatedAt.getTime())) {
    throw new ValidationError("Invalid pagination cursor");
  }

  return { updatedAt, publicId: candidate.publicId };
}

function mapBookSource(doc: BookSourceDoc): BookSource {
  const source: {
    kind: BookSource["kind"];
    deviceId?: string;
    driveFileId?: string;
    driveRevisionId?: string;
    isLectorManaged?: boolean;
    importedAt: Date;
  } = {
    kind: doc.kind,
    importedAt: new Date(doc.importedAt.getTime()),
  };
  if (doc.deviceId !== undefined) {
    source.deviceId = doc.deviceId;
  }
  if (doc.driveFileId !== undefined) {
    source.driveFileId = doc.driveFileId;
  }
  if (doc.driveRevisionId !== undefined) {
    source.driveRevisionId = doc.driveRevisionId;
  }
  if (doc.isLectorManaged !== undefined) {
    source.isLectorManaged = doc.isLectorManaged;
  }
  return source;
}

function mapBookCover(doc: BookCoverDoc): BookCover {
  const cover: { source: string; driveFileId?: string } = { source: doc.source };
  if (doc.driveFileId !== undefined) {
    cover.driveFileId = doc.driveFileId;
  }
  return cover;
}

function mapCatalogProvenance(doc: BookCatalogProvenanceDoc): CatalogProvenance {
  return {
    catalogId: doc.catalogId,
    source: doc.source,
    externalId: doc.externalId,
    assetId: doc.assetId,
    licenseStatus: doc.licenseStatus,
    attributionUrl: doc.attributionUrl,
    originalFilename: doc.originalFilename,
    sha256: doc.sha256,
    importedAt: doc.importedAt,
  };
}

export function toBookRecord(doc: Omit<BookDoc, "_id"> & { _id?: unknown }): BookRecord {
  const record: {
    publicId: PublicId;
    ownerId: PublicId;
    title: string;
    authors: readonly string[];
    description?: string;
    language?: string;
    format: BookRecord["format"];
    originalFileName?: string;
    fileSizeBytes?: number;
    contentFingerprint?: string;
    cover?: BookCover;
    sources: readonly BookSource[];
    sourceType?: BookRecord["sourceType"];
    catalogProvenance?: CatalogProvenance;
    status: BookRecord["status"];
    createdAt: Date;
    updatedAt: Date;
    deletedAt?: Date | null;
    revision?: number;
    schemaVersion: number;
  } = {
    publicId: doc.publicId,
    ownerId: doc.ownerId,
    title: doc.title,
    authors: [...doc.authors],
    format: doc.format,
    sources: doc.sources.map(mapBookSource),
    status: doc.status,
    createdAt: new Date(doc.createdAt.getTime()),
    updatedAt: new Date(doc.updatedAt.getTime()),
    schemaVersion: doc.schemaVersion,
  };
  if (doc.deletedAt instanceof Date) {
    record.deletedAt = new Date(doc.deletedAt.getTime());
  } else if (doc.deletedAt === null) {
    record.deletedAt = null;
  }
  if (doc.revision !== undefined) {
    record.revision = doc.revision;
  }
  if (doc.description !== undefined) {
    record.description = doc.description;
  }
  if (doc.language !== undefined) {
    record.language = doc.language;
  }
  if (doc.originalFileName !== undefined) {
    record.originalFileName = doc.originalFileName;
  }
  if (doc.fileSizeBytes !== undefined) {
    record.fileSizeBytes = doc.fileSizeBytes;
  }
  if (doc.contentFingerprint !== undefined) {
    record.contentFingerprint = doc.contentFingerprint;
  }
  if (doc.cover !== undefined) {
    record.cover = mapBookCover(doc.cover);
  }
  if (doc.sourceType !== undefined) {
    record.sourceType = doc.sourceType;
  }
  if (doc.catalogProvenance !== undefined) {
    record.catalogProvenance = mapCatalogProvenance(doc.catalogProvenance);
  }
  return record;
}

export function toBookPreferencesRecord(
  doc: Omit<BookPreferencesDoc, "_id"> & { _id?: unknown },
): BookPreferencesRecord {
  const record: {
    ownerId: PublicId;
    bookId: PublicId;
    format: BookPreferencesRecord["format"];
    epubLayout?: BookPreferencesRecord["epubLayout"];
    fontFamily?: string;
    fontSize?: number;
    lineHeight?: number;
    margins?: number;
    theme?: BookPreferencesRecord["theme"];
    pdfZoom?: number;
    pdfPageFit?: BookPreferencesRecord["pdfPageFit"];
    readingSpeed?: BookPreferencesRecord["readingSpeed"];
    updatedAt: Date;
  } = {
    ownerId: doc.ownerId,
    bookId: doc.bookId,
    format: doc.format,
    updatedAt: new Date(doc.updatedAt.getTime()),
  };
  if (doc.epubLayout !== undefined) {
    record.epubLayout = doc.epubLayout;
  }
  if (doc.fontFamily !== undefined) {
    record.fontFamily = doc.fontFamily;
  }
  if (doc.fontSize !== undefined) {
    record.fontSize = doc.fontSize;
  }
  if (doc.lineHeight !== undefined) {
    record.lineHeight = doc.lineHeight;
  }
  if (doc.margins !== undefined) {
    record.margins = doc.margins;
  }
  if (doc.theme !== undefined) {
    record.theme = doc.theme;
  }
  if (doc.pdfZoom !== undefined) {
    record.pdfZoom = doc.pdfZoom;
  }
  if (doc.pdfPageFit !== undefined) {
    record.pdfPageFit = doc.pdfPageFit;
  }
  if (doc.readingSpeed === null) {
    record.readingSpeed = null;
  } else if (doc.readingSpeed !== undefined && doc.readingSpeed.updatedAt instanceof Date) {
    record.readingSpeed = {
      emaWpm: doc.readingSpeed.emaWpm ?? null,
      recentWpms: Array.isArray(doc.readingSpeed.recentWpms)
        ? [...doc.readingSpeed.recentWpms]
        : [],
      sampleCount: doc.readingSpeed.sampleCount ?? 0,
      globalBaselineWpm: doc.readingSpeed.globalBaselineWpm ?? null,
      updatedAt: new Date(doc.readingSpeed.updatedAt.getTime()),
    };
  }
  return record;
}

export function toCollectionRecord(
  doc: Omit<CollectionDoc, "_id"> & { _id?: unknown },
): CollectionRecord {
  const record: {
    publicId: PublicId;
    ownerId: PublicId;
    name: string;
    description?: string;
    createdAt: Date;
    updatedAt: Date;
    deletedAt?: Date | null;
    revision?: number;
    schemaVersion: number;
  } = {
    publicId: doc.publicId,
    ownerId: doc.ownerId,
    name: doc.name,
    createdAt: new Date(doc.createdAt.getTime()),
    updatedAt: new Date(doc.updatedAt.getTime()),
    schemaVersion: doc.schemaVersion,
  };
  if (doc.deletedAt instanceof Date) {
    record.deletedAt = new Date(doc.deletedAt.getTime());
  } else if (doc.deletedAt === null) {
    record.deletedAt = null;
  }
  if (doc.revision !== undefined) {
    record.revision = doc.revision;
  }
  if (doc.description !== undefined) {
    record.description = doc.description;
  }
  return record;
}

export function toCollectionMembershipRecord(
  doc: Omit<CollectionMembershipDoc, "_id"> & { _id?: unknown },
): CollectionMembershipRecord {
  const record: {
    ownerId: PublicId;
    collectionId: PublicId;
    bookId: PublicId;
    order?: number;
    addedAt: Date;
  } = {
    ownerId: doc.ownerId,
    collectionId: doc.collectionId,
    bookId: doc.bookId,
    addedAt: new Date(doc.addedAt.getTime()),
  };
  if (doc.order !== undefined) {
    record.order = doc.order;
  }
  return record;
}

export function toReadingProgressRecord(
  doc: Omit<ReadingProgressDoc, "_id"> & { _id?: unknown },
): ReadingProgressRecord {
  const record: {
    ownerId: PublicId;
    bookId: PublicId;
    format: ReadingProgressRecord["format"];
    progress: number;
    location?: Readonly<Record<string, unknown>>;
    lastReadAt: Date;
    sourceDeviceId?: string;
    revision: number;
    updatedAt: Date;
    schemaVersion: number;
  } = {
    ownerId: doc.ownerId,
    bookId: doc.bookId,
    format: doc.format,
    progress: doc.progress,
    lastReadAt: new Date(doc.lastReadAt.getTime()),
    revision: doc.revision,
    updatedAt: new Date(doc.updatedAt.getTime()),
    schemaVersion: doc.schemaVersion,
  };
  if (doc.location !== undefined) {
    record.location = { ...doc.location };
  }
  if (doc.sourceDeviceId !== undefined) {
    record.sourceDeviceId = doc.sourceDeviceId;
  }
  return record;
}
