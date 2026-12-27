import type { AnnotationRecord, AnnotationType } from "@lector/contracts";
import { type FormEvent, useState } from "react";
import type { AnnotationFilters, UseAnnotationsResult } from "./useAnnotations.js";

export interface ReviewBookOption {
  readonly publicId: string;
  readonly title: string;
}

export interface AnnotationsReviewViewProps {
  readonly annotations: UseAnnotationsResult;
  readonly books?: readonly ReviewBookOption[] | undefined;
  readonly onJumpToAnchor?: ((annotation: AnnotationRecord) => void) | undefined;
  readonly onRepairAnchor?: ((annotation: AnnotationRecord) => void) | undefined;
}

export function AnnotationsReviewView(props: AnnotationsReviewViewProps) {
  const { annotations, books, onJumpToAnchor, onRepairAnchor } = props;
  const { filters } = annotations;

  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftNote, setDraftNote] = useState("");

  const bookTitleById = new Map((books ?? []).map((book) => [book.publicId, book.title]));

  const applyFilterPatch = (patch: Partial<AnnotationFilters>) => {
    const nextFilters: AnnotationFilters = { ...filters, ...patch };
    annotations.setFilters(nextFilters);
    void annotations.load(nextFilters);
  };

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void annotations.load(filters);
  };

  const startEdit = (annotation: AnnotationRecord) => {
    setEditingId(annotation.publicId);
    setDraftNote(annotation.note ?? "");
  };

  const cancelEdit = () => {
    setEditingId(null);
    setDraftNote("");
  };

  const handleSaveNote = (event: FormEvent<HTMLFormElement>, annotation: AnnotationRecord) => {
    event.preventDefault();
    void annotations
      .updateAnnotation(annotation.publicId, {
        note: draftNote,
        baseRevision: annotation.revision,
      })
      .then((updated) => {
        if (updated !== null) {
          setEditingId(null);
          setDraftNote("");
        }
      });
  };

  return (
    <section aria-label="Annotations review" style={{ width: "100%" }}>
      <header
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.5rem",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: "0.75rem",
        }}
      >
        <h2 style={{ margin: 0, fontSize: "1.2rem" }}>Annotations review</h2>
        <button
          type="button"
          disabled={annotations.loading || annotations.busy}
          onClick={() => void annotations.load()}
        >
          Refresh
        </button>
      </header>

      <form
        onSubmit={handleSearchSubmit}
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.5rem",
          alignItems: "center",
          marginBottom: "0.75rem",
        }}
      >
        <label htmlFor="review-filter-book">Book</label>
        {books !== undefined && books.length > 0 ? (
          <select
            id="review-filter-book"
            value={filters.bookId ?? ""}
            onChange={(event) => applyFilterPatch({ bookId: event.target.value || undefined })}
          >
            <option value="">All books</option>
            {books.map((book) => (
              <option key={book.publicId} value={book.publicId}>
                {book.title}
              </option>
            ))}
          </select>
        ) : (
          <input
            id="review-filter-book"
            type="text"
            placeholder="Book ID"
            value={filters.bookId ?? ""}
            onChange={(event) =>
              annotations.setFilters({
                ...filters,
                bookId: event.target.value || undefined,
              })
            }
          />
        )}

        <label htmlFor="review-filter-type">Type</label>
        <select
          id="review-filter-type"
          value={filters.type ?? ""}
          onChange={(event) => {
            const value = event.target.value;
            applyFilterPatch({
              type: value === "" ? undefined : (value as AnnotationType),
            });
          }}
        >
          <option value="">All types</option>
          <option value="highlight">Highlight</option>
          <option value="note">Note</option>
          <option value="bookmark">Bookmark</option>
        </select>

        <label htmlFor="review-filter-search">Search</label>
        <input
          id="review-filter-search"
          type="search"
          placeholder="Search annotations"
          value={filters.q ?? ""}
          onChange={(event) => annotations.setFilters({ ...filters, q: event.target.value })}
        />

        <label>
          <input
            type="checkbox"
            checked={filters.anchorState === "unresolved"}
            onChange={(event) =>
              applyFilterPatch({
                anchorState: event.target.checked ? "unresolved" : undefined,
              })
            }
          />
          Unresolved only
        </label>

        <button type="submit" disabled={annotations.loading}>
          Apply
        </button>
      </form>

      {annotations.errorMessage !== null && (
        <div role="alert" style={{ marginBottom: "0.75rem" }}>
          {annotations.errorMessage}
        </div>
      )}

      {annotations.loading ? (
        <p>Loading annotations…</p>
      ) : annotations.items.length === 0 ? (
        <p>No matching annotations.</p>
      ) : (
        <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {annotations.items.map((annotation) => {
            const isEditing = editingId === annotation.publicId;
            const isUnresolved = annotation.anchorState === "unresolved";
            const isDeleted = annotation.deletedAt !== undefined && annotation.deletedAt !== null;
            const bookLabel = bookTitleById.get(annotation.bookId) ?? annotation.bookId;

            return (
              <li
                key={annotation.publicId}
                style={{
                  border: "1px solid #d4d4d8",
                  borderRadius: 4,
                  padding: "0.5rem",
                  marginBottom: "0.5rem",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: "0.5rem",
                    alignItems: "center",
                    fontSize: "0.85rem",
                  }}
                >
                  <strong>{bookLabel}</strong>
                  <span>{annotation.type}</span>
                  {annotation.color !== "none" && <span>({annotation.color})</span>}
                  {isDeleted && <span>Deleted</span>}
                  {isUnresolved &&
                    (onRepairAnchor !== undefined ? (
                      <button
                        type="button"
                        disabled={annotations.busy}
                        onClick={() => onRepairAnchor(annotation)}
                      >
                        Unresolved — Repair
                      </button>
                    ) : (
                      <span>Unresolved — Repair</span>
                    ))}
                </div>

                {annotation.selectedText !== undefined && annotation.selectedText !== "" && (
                  <blockquote style={{ margin: "0.25rem 0" }}>{annotation.selectedText}</blockquote>
                )}

                {isEditing ? (
                  <form onSubmit={(event) => handleSaveNote(event, annotation)}>
                    <label htmlFor={`review-note-${annotation.publicId}`}>Note</label>
                    <textarea
                      id={`review-note-${annotation.publicId}`}
                      rows={3}
                      value={draftNote}
                      disabled={annotations.busy}
                      onChange={(event) => setDraftNote(event.target.value)}
                      style={{ display: "block", width: "100%", margin: "0.25rem 0" }}
                    />
                    <div style={{ display: "flex", gap: "0.25rem" }}>
                      <button type="submit" disabled={annotations.busy}>
                        Save
                      </button>
                      <button type="button" disabled={annotations.busy} onClick={cancelEdit}>
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  annotation.note !== undefined &&
                  annotation.note !== "" && <p style={{ margin: "0.25rem 0" }}>{annotation.note}</p>
                )}

                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: "0.25rem",
                    marginTop: "0.25rem",
                  }}
                >
                  {onJumpToAnchor !== undefined && (
                    <button
                      type="button"
                      disabled={annotations.busy}
                      onClick={() => onJumpToAnchor(annotation)}
                    >
                      Jump
                    </button>
                  )}
                  {!isEditing && !isDeleted && (
                    <button
                      type="button"
                      disabled={annotations.busy}
                      onClick={() => startEdit(annotation)}
                    >
                      Edit
                    </button>
                  )}
                  {!isDeleted && (
                    <button
                      type="button"
                      disabled={annotations.busy}
                      onClick={() => void annotations.deleteAnnotation(annotation.publicId)}
                    >
                      Delete
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {annotations.nextCursor !== null && (
        <button
          type="button"
          disabled={annotations.loadingMore || annotations.busy}
          onClick={() => void annotations.loadMore()}
        >
          {annotations.loadingMore ? "Loading…" : "Load more"}
        </button>
      )}
    </section>
  );
}
