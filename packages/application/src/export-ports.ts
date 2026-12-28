import type {
  BookReviewRecord,
  ExportJobRecord,
  PublicId,
  ReadingSessionRecord,
} from "@lector/domain";

export interface ExportFileEntry {
  readonly path: string;
  readonly content: string | Uint8Array;
}

export interface ExportAnnotationEntry {
  readonly publicId: string;
  readonly bookId: string;
  readonly bookTitle?: string | undefined;
  readonly kind?: string | undefined;
  readonly quote?: string | undefined;
  readonly note?: string | undefined;
  readonly color?: string | undefined;
  readonly createdAt?: string | undefined;
  readonly updatedAt?: string | undefined;
}

export interface ExportAiHistoryEntry {
  readonly publicId: string;
  readonly bookId?: string | undefined;
  readonly tool: string;
  readonly prompt?: string | undefined;
  readonly response?: string | undefined;
  readonly createdAt: string;
}

export interface ExportUserData {
  readonly profile: Readonly<Record<string, unknown>>;
  readonly books: readonly Readonly<Record<string, unknown>>[];
  readonly collections: readonly Readonly<Record<string, unknown>>[];
  readonly progress: readonly Readonly<Record<string, unknown>>[];
  readonly annotations: readonly ExportAnnotationEntry[];
  readonly vocabulary: readonly Readonly<Record<string, unknown>>[];
  readonly reviews: readonly BookReviewRecord[];
  readonly goals: readonly Readonly<Record<string, unknown>>[];
  readonly sessions: readonly ReadingSessionRecord[];
  readonly aiHistory?: readonly ExportAiHistoryEntry[] | undefined;
}

export interface ExportJobRepository {
  create(job: ExportJobRecord): Promise<ExportJobRecord>;
  update(job: ExportJobRecord): Promise<ExportJobRecord>;
  findByOwnerAndPublicId(ownerId: PublicId, publicId: PublicId): Promise<ExportJobRecord | null>;
  listByOwner(ownerId: PublicId): Promise<readonly ExportJobRecord[]>;
}

export interface ExportDataSourcePort {
  loadUserExportData(
    ownerId: PublicId,
    options: { readonly includeAiHistory: boolean },
  ): Promise<ExportUserData>;
}

export interface ExportArchiveBuilderPort {
  buildZip(files: readonly ExportFileEntry[]): Uint8Array | Promise<Uint8Array>;
}
