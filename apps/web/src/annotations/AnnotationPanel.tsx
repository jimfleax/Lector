import type { AnnotationRecord } from "@lector/contracts";
import { type FormEvent, useState } from "react";

export interface AnnotationPanelProps {
  readonly items: readonly AnnotationRecord[];
  readonly loading: boolean;
  readonly busy: boolean;
  readonly errorMessage: string | null;
  readonly nextCursor?: string | null | undefined;
  readonly loadingMore?: boolean | undefined;
  readonly onRefresh?: (() => void | Promise<unknown>) | undefined;
  readonly onLoadMore?: (() => void | Promise<unknown>) | undefined;
  readonly onJumpToAnchor?: ((annotation: AnnotationRecord) => void) | undefined;
  readonly onUpdateNote?:
    | ((annotationId: string, note: string, baseRevision: number) => void | Promise<unknown>)
    | undefined;
  readonly onDelete?: ((annotationId: string) => void | Promise<unknown>) | undefined;
  readonly onRepairAnchor?: ((annotation: AnnotationRecord) => void) | undefined;
}

export function AnnotationPanel(props: AnnotationPanelProps) {
  const {
    items,
    loading,
    busy,
    errorMessage,
    nextCursor = null,
    loadingMore = false,
    onRefresh,
    onLoadMore,
    onJumpToAnchor,
    onUpdateNote,
    onDelete,
    onRepairAnchor,
  } = props;

  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftNote, setDraftNote] = useState("");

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
    if (!onUpdateNote) {
      return;
    }
    void Promise.resolve(onUpdateNote(annotation.publicId, draftNote, annotation.revision)).then(
      () => {
        setEditingId(null);
        setDraftNote("");
      },
    );
  };

  return (
    <aside aria-label="Annotations" style={{ width: "100%" }}>
      <header
        style={{
          display: "flex",
          gap: "0.5rem",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: "0.5rem",
        }}
      >
        <h2 style={{ margin: 0, fontSize: "1rem" }}>Annotations</h2>
        {onRefresh !== undefined && (
          <button type="button" disabled={loading || busy} onClick={() => void onRefresh()}>
            Refresh
          </button>
        )}
      </header>

      {errorMessage !== null && (
        <div role="alert" style={{ marginBottom: "0.5rem" }}>
          {errorMessage}
        </div>
      )}

      {loading ? (
        <p>Loading annotations…</p>
      ) : items.length === 0 ? (
        <p>No annotations yet.</p>
      ) : (
        <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {items.map((annotation) => {
            const isEditing = editingId === annotation.publicId;
            const isUnresolved = annotation.anchorState === "unresolved";
            const isDeleted = annotation.deletedAt !== undefined && annotation.deletedAt !== null;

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
                  <span>{annotation.type}</span>
                  {annotation.color !== "none" && <span>({annotation.color})</span>}
                  {isDeleted && <span>Deleted</span>}
                  {isUnresolved &&
                    (onRepairAnchor !== undefined ? (
                      <button
                        type="button"
                        disabled={busy}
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
                    <label htmlFor={`annotation-note-${annotation.publicId}`}>Note</label>
                    <textarea
                      id={`annotation-note-${annotation.publicId}`}
                      rows={3}
                      value={draftNote}
                      disabled={busy}
                      onChange={(event) => setDraftNote(event.target.value)}
                      style={{ display: "block", width: "100%", margin: "0.25rem 0" }}
                    />
                    <div style={{ display: "flex", gap: "0.25rem" }}>
                      <button type="submit" disabled={busy}>
                        Save
                      </button>
                      <button type="button" disabled={busy} onClick={cancelEdit}>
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
                      disabled={busy}
                      onClick={() => onJumpToAnchor(annotation)}
                    >
                      Jump
                    </button>
                  )}
                  {onUpdateNote !== undefined && !isEditing && !isDeleted && (
                    <button type="button" disabled={busy} onClick={() => startEdit(annotation)}>
                      Edit
                    </button>
                  )}
                  {onDelete !== undefined && !isDeleted && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onDelete(annotation.publicId)}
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

      {nextCursor !== null && onLoadMore !== undefined && (
        <button type="button" disabled={loadingMore || busy} onClick={() => void onLoadMore()}>
          {loadingMore ? "Loading…" : "Load more"}
        </button>
      )}
    </aside>
  );
}
