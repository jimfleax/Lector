import type {
  AnchorState,
  AnnotationRecord,
  AnnotationType,
  HighlightColor,
  PublicId,
} from "@lector/domain";
import type { CursorPage } from "./library-ports.js";

export interface ListAnnotationsOptions {
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
  readonly bookId?: PublicId | undefined;
  readonly type?: AnnotationType | undefined;
  readonly anchorState?: AnchorState | undefined;
  readonly query?: string | undefined;
  readonly includeDeleted?: boolean | undefined;
}

/** Allowed mutable fields for owner-scoped annotation updates (never ownerId, bookId, or publicId). */
export interface AnnotationUpdatePatch {
  readonly selectedText?: string | undefined;
  readonly note?: string | undefined;
  readonly location?: Readonly<Record<string, unknown>> | undefined;
  readonly color?: HighlightColor | undefined;
  readonly anchorState?: AnchorState | undefined;
  readonly anchorConfidence?: number | undefined;
  readonly deletedAt?: Date | null | undefined;
  readonly revision: number;
  readonly updatedAt: Date;
  readonly expectedRevision?: number | undefined;
  readonly requireNotDeleted?: boolean | undefined;
}

export interface FindAnnotationOptions {
  readonly includeDeleted?: boolean | undefined;
}

export interface AnnotationRepository {
  listByOwner(
    ownerId: PublicId,
    options?: ListAnnotationsOptions,
  ): Promise<CursorPage<AnnotationRecord>>;
  findByPublicId(
    ownerId: PublicId,
    annotationId: PublicId,
    options?: FindAnnotationOptions,
  ): Promise<AnnotationRecord | null>;
  create(annotation: AnnotationRecord): Promise<AnnotationRecord>;
  update(
    ownerId: PublicId,
    annotationId: PublicId,
    patch: AnnotationUpdatePatch,
  ): Promise<AnnotationRecord | null>;
}
