import type { VocabReviewStatus, VocabularyEntry } from "@lector/contracts";
import { MAX_VOCAB_NOTE_LENGTH, VOCAB_REVIEW_STATUSES } from "@lector/domain";
import { type FormEvent, useState } from "react";
import type { VocabularyApiClient } from "./api.js";
import { type UseVocabularyResult, useVocabulary } from "./useVocabulary.js";

export interface VocabularyViewProps {
  readonly api: VocabularyApiClient;
  readonly bookId?: string;
  readonly autoLoad?: boolean;
  /** Optional externally-managed hook result for tests or custom shells. */
  readonly vocabulary?: UseVocabularyResult;
}

export function VocabularyView(props: VocabularyViewProps) {
  const { api, bookId, autoLoad = false, vocabulary: externalVocabulary } = props;
  const internalVocabulary = useVocabulary(api, {
    autoLoad: externalVocabulary ? false : autoLoad,
    ...(bookId !== undefined ? { initialBookId: bookId } : {}),
  });
  const vocabulary = externalVocabulary ?? internalVocabulary;

  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [draftNote, setDraftNote] = useState("");

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void vocabulary.refresh({ q: vocabulary.q });
  };

  const handleFilterStatusChange = (value: string) => {
    const nextStatus = value === "" ? undefined : (value as VocabReviewStatus);
    vocabulary.setReviewStatus(nextStatus);
    void vocabulary.refresh({ reviewStatus: nextStatus });
  };

  const handleStartEditNote = (entry: VocabularyEntry) => {
    setEditingEntryId(entry.publicId);
    setDraftNote(entry.note ?? "");
  };

  const handleSaveNote = (entry: VocabularyEntry) => {
    void vocabulary
      .updateEntry(entry.publicId, {
        note: draftNote === "" ? null : draftNote,
        baseRevision: entry.revision,
      })
      .then((updated) => {
        if (updated !== null) {
          setEditingEntryId(null);
          setDraftNote("");
        }
      });
  };

  const handleToggleStatus = (entry: VocabularyEntry, status: VocabReviewStatus) => {
    if (entry.reviewStatus === status) {
      return;
    }
    void vocabulary.updateEntry(entry.publicId, {
      reviewStatus: status,
      baseRevision: entry.revision,
    });
  };

  return (
    <section aria-label="Vocabulary">
      <header>
        <h2>Vocabulary</h2>
        <button
          type="button"
          disabled={vocabulary.loading || vocabulary.busy}
          onClick={() => void vocabulary.refresh()}
        >
          Refresh
        </button>
      </header>

      <search>
        <form onSubmit={handleSearchSubmit}>
          <label htmlFor="vocab-search">Search</label>
          <input
            id="vocab-search"
            type="search"
            placeholder="Search terms"
            value={vocabulary.q}
            onChange={(event) => vocabulary.setQuery(event.target.value)}
          />
          <label htmlFor="vocab-filter-status">Status</label>
          <select
            id="vocab-filter-status"
            value={vocabulary.reviewStatus ?? ""}
            onChange={(event) => handleFilterStatusChange(event.target.value)}
          >
            <option value="">All</option>
            {VOCAB_REVIEW_STATUSES.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
          <button type="submit" disabled={vocabulary.loading || vocabulary.busy}>
            Search
          </button>
        </form>
      </search>

      {vocabulary.errorMessage !== null && <div role="alert">{vocabulary.errorMessage}</div>}

      {vocabulary.loading && vocabulary.entries.length === 0 ? (
        <p>Loading vocabulary…</p>
      ) : vocabulary.entries.length === 0 ? (
        <p>No vocabulary entries yet.</p>
      ) : (
        <ul aria-label="Saved vocabulary terms">
          {vocabulary.entries.map((entry) => {
            const isEditing = editingEntryId === entry.publicId;
            return (
              <li key={entry.publicId}>
                <div>
                  <strong>{entry.term}</strong>
                  {entry.language && <span> ({entry.language})</span>}
                  {entry.normalizedTerm !== entry.term && (
                    <span> — normalized: {entry.normalizedTerm}</span>
                  )}
                </div>

                {entry.context && <blockquote>{entry.context}</blockquote>}

                {entry.aiDefinition && (
                  <div>
                    <span>AI definition (unverified)</span>
                    <p>{entry.aiDefinition}</p>
                  </div>
                )}

                {isEditing ? (
                  <div>
                    <label htmlFor={`vocab-note-${entry.publicId}`}>Note</label>
                    <textarea
                      id={`vocab-note-${entry.publicId}`}
                      rows={2}
                      maxLength={MAX_VOCAB_NOTE_LENGTH}
                      value={draftNote}
                      disabled={vocabulary.busy}
                      onChange={(event) => setDraftNote(event.target.value)}
                    />
                    <button
                      type="button"
                      disabled={vocabulary.busy}
                      onClick={() => handleSaveNote(entry)}
                    >
                      Save note
                    </button>
                    <button
                      type="button"
                      disabled={vocabulary.busy}
                      onClick={() => {
                        setEditingEntryId(null);
                        setDraftNote("");
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div>
                    {entry.note && <p>{entry.note}</p>}
                    <button
                      type="button"
                      disabled={vocabulary.busy}
                      onClick={() => handleStartEditNote(entry)}
                    >
                      Edit note
                    </button>
                  </div>
                )}

                <div>
                  <fieldset>
                    <legend>Status for {entry.term}</legend>
                    {VOCAB_REVIEW_STATUSES.map((status) => (
                      <button
                        key={status}
                        type="button"
                        aria-pressed={entry.reviewStatus === status}
                        disabled={vocabulary.busy}
                        onClick={() => handleToggleStatus(entry, status)}
                      >
                        {status}
                      </button>
                    ))}
                  </fieldset>
                  <button
                    type="button"
                    disabled={vocabulary.busy}
                    onClick={() => void vocabulary.deleteEntry(entry.publicId)}
                  >
                    Delete
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {vocabulary.nextCursor !== null && (
        <button
          type="button"
          disabled={vocabulary.loading || vocabulary.busy}
          onClick={() => void vocabulary.loadMore()}
        >
          Load more
        </button>
      )}
    </section>
  );
}
