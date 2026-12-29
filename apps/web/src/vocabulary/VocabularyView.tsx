import type { VocabReviewStatus, VocabularyEntry } from "@lector/contracts";
import { MAX_VOCAB_NOTE_LENGTH, VOCAB_REVIEW_STATUSES } from "@lector/domain";
import { BookMarked, Pencil, RefreshCw, Search, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Badge } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import { Input } from "../components/ui/input.js";
import { Reveal } from "../components/ui/motion-primitives.js";
import { Textarea } from "../components/ui/textarea.js";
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

  const entryCount = vocabulary.entries.length;

  return (
    <section
      aria-label="Vocabulary"
      className="mx-auto flex w-full max-w-[1200px] flex-col gap-8 py-2 sm:gap-10 sm:py-4"
    >
      <Reveal duration={0.32} yOffset={6}>
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <h2 className="m-0 font-serif text-[clamp(2rem,3.3vw,2.75rem)] font-normal leading-[1.08] tracking-[-0.015em] text-[var(--foreground)]">
              Vocabulary
            </h2>
            {entryCount > 0 && (
              <p className="m-0 font-sans text-[0.875rem] tabular-nums text-[var(--muted-foreground)]">
                {entryCount} {entryCount === 1 ? "saved term" : "saved terms"}
                {vocabulary.nextCursor !== null ? " · more available" : ""}
              </p>
            )}
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={vocabulary.loading || vocabulary.refreshing || vocabulary.busy}
            onClick={() => void vocabulary.refresh()}
          >
            <RefreshCw
              className={vocabulary.loading || vocabulary.refreshing ? "animate-spin" : undefined}
            />
            Refresh
          </Button>
        </header>
      </Reveal>

      <Reveal delay={0.04} duration={0.32} yOffset={6}>
        <search>
          <form
            onSubmit={handleSearchSubmit}
            className="flex flex-col gap-3 sm:flex-row sm:items-center"
          >
            <div className="relative flex-1">
              <label htmlFor="vocab-search" className="sr-only">
                Search
              </label>
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-[var(--muted-foreground)]"
              />
              <Input
                id="vocab-search"
                type="search"
                placeholder="Search terms"
                value={vocabulary.q}
                onChange={(event) => vocabulary.setQuery(event.target.value)}
                className="pl-10"
              />
            </div>

            <div className="flex items-center gap-2.5">
              <label htmlFor="vocab-filter-status" className="sr-only">
                Status
              </label>
              <select
                id="vocab-filter-status"
                value={vocabulary.reviewStatus ?? ""}
                onChange={(event) => handleFilterStatusChange(event.target.value)}
                className="h-9.5 cursor-pointer rounded-[12px] border border-transparent bg-[var(--surface-soft)] px-3.5 font-sans text-[0.875rem] font-medium text-[var(--foreground)] capitalize outline-none transition-[background-color,border-color,box-shadow] duration-150 hover:bg-[var(--surface-hover)] focus-visible:border-[var(--ns-accent)]/40 focus-visible:bg-[var(--background)] focus-visible:ring-2 focus-visible:ring-[var(--ns-accent)]/25"
              >
                <option value="">All</option>
                {VOCAB_REVIEW_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>

              <Button
                type="submit"
                variant="secondary"
                disabled={vocabulary.loading || vocabulary.busy}
              >
                Search
              </Button>
            </div>
          </form>
        </search>
      </Reveal>

      {vocabulary.errorMessage !== null && (
        <div
          role="alert"
          className="rounded-[14px] bg-[var(--destructive-soft)] px-4 py-3 font-sans text-[0.875rem] text-[var(--destructive)]"
        >
          {vocabulary.errorMessage}
        </div>
      )}

      {vocabulary.loading && vocabulary.entries.length === 0 ? (
        <div className="rounded-[20px] bg-[var(--surface-soft)] px-6 py-12 text-center">
          <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
            Loading vocabulary…
          </p>
        </div>
      ) : vocabulary.entries.length === 0 ? (
        <Reveal delay={0.06} duration={0.34} yOffset={6}>
          <div className="flex flex-col items-center gap-3 rounded-[20px] bg-[var(--surface-soft)] px-6 py-14 text-center">
            <BookMarked
              aria-hidden="true"
              className="size-6 text-[var(--muted-foreground)] opacity-70"
            />
            <p className="m-0 font-serif text-[1.375rem] font-normal text-[var(--foreground)]">
              No vocabulary entries yet.
            </p>
            <p className="m-0 max-w-sm font-sans text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]">
              Select a word while reading to keep it here alongside its context and notes.
            </p>
          </div>
        </Reveal>
      ) : (
        <ul
          aria-label="Saved vocabulary terms"
          className="m-0 grid list-none grid-cols-1 gap-4 p-0 2xl:grid-cols-2"
        >
          {vocabulary.entries.map((entry, index) => {
            const isEditing = editingEntryId === entry.publicId;
            return (
              <li key={entry.publicId} className="h-full">
                <Reveal
                  delay={Math.min(index * 0.04, 0.24)}
                  duration={0.34}
                  yOffset={8}
                  className="h-full"
                >
                  <article className="flex h-full flex-col gap-4 rounded-[20px] bg-[var(--surface-soft)] px-5 py-5 transition-colors duration-150 hover:bg-[var(--surface-hover)] sm:px-6 sm:py-6">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="flex flex-wrap items-baseline gap-2.5">
                        <strong className="font-serif text-[1.5rem] font-medium leading-[1.2] tracking-[-0.01em] text-[var(--foreground)]">
                          {entry.term}
                        </strong>
                        {entry.language && (
                          <Badge variant="neutral" className="uppercase tracking-[0.04em]">
                            {entry.language}
                          </Badge>
                        )}
                      </div>
                      {entry.normalizedTerm !== entry.term && (
                        <span className="font-sans text-[0.75rem] text-[var(--muted-foreground)]">
                          normalized: {entry.normalizedTerm}
                        </span>
                      )}
                    </div>

                    {entry.context && (
                      <blockquote className="m-0 border-l-2 border-[var(--ns-accent)]/35 pl-3.5 font-serif text-[1.0625rem] italic leading-[1.55] text-[var(--foreground)]/85">
                        {entry.context}
                      </blockquote>
                    )}

                    {entry.aiDefinition && (
                      <div className="flex flex-col gap-1.5 rounded-[12px] bg-[var(--background)]/75 px-3.5 py-3 dark:bg-[var(--background)]/45">
                        <Badge variant="warning">AI definition (unverified)</Badge>
                        <p className="m-0 font-sans text-[0.875rem] leading-[1.55] text-[var(--muted-foreground)]">
                          {entry.aiDefinition}
                        </p>
                      </div>
                    )}

                    {isEditing ? (
                      <div className="flex flex-col gap-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor={`vocab-note-${entry.publicId}`}
                            className="font-sans text-[0.75rem] font-medium text-[var(--muted-foreground)]"
                          >
                            Note
                          </label>
                          <span className="font-sans text-[0.75rem] tabular-nums text-[var(--muted-foreground)]">
                            {draftNote.length}/{MAX_VOCAB_NOTE_LENGTH}
                          </span>
                        </div>
                        <Textarea
                          id={`vocab-note-${entry.publicId}`}
                          rows={2}
                          maxLength={MAX_VOCAB_NOTE_LENGTH}
                          value={draftNote}
                          disabled={vocabulary.busy}
                          onChange={(event) => setDraftNote(event.target.value)}
                          className="bg-[var(--background)] dark:bg-[var(--background)]/60"
                        />
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="default"
                            disabled={vocabulary.busy}
                            onClick={() => handleSaveNote(entry)}
                          >
                            Save note
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={vocabulary.busy}
                            onClick={() => {
                              setEditingEntryId(null);
                              setDraftNote("");
                            }}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col items-start gap-2">
                        {entry.note && (
                          <p className="m-0 font-sans text-[0.875rem] leading-[1.55] text-[var(--foreground)]/90">
                            {entry.note}
                          </p>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={vocabulary.busy}
                          onClick={() => handleStartEditNote(entry)}
                          className="-ml-2 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                        >
                          <Pencil className="size-3.5" />
                          Edit note
                        </Button>
                      </div>
                    )}

                    <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-1">
                      <fieldset className="m-0 flex flex-wrap items-center gap-1 rounded-[12px] border-0 bg-[var(--background)]/70 p-1 dark:bg-[var(--background)]/40">
                        <legend className="sr-only">Status for {entry.term}</legend>
                        {VOCAB_REVIEW_STATUSES.map((status) => {
                          const isActive = entry.reviewStatus === status;
                          return (
                            <button
                              key={status}
                              type="button"
                              aria-pressed={isActive}
                              disabled={vocabulary.busy}
                              onClick={() => handleToggleStatus(entry, status)}
                              className={
                                isActive
                                  ? "rounded-[9px] bg-[var(--sidebar-active)] px-3 py-1 font-sans text-[0.8125rem] font-medium text-[var(--sidebar-active-fg)] capitalize transition-colors disabled:pointer-events-none disabled:opacity-50"
                                  : "rounded-[9px] bg-transparent px-3 py-1 font-sans text-[0.8125rem] font-medium text-[var(--muted-foreground)] capitalize transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] disabled:pointer-events-none disabled:opacity-50"
                              }
                            >
                              {status}
                            </button>
                          );
                        })}
                      </fieldset>

                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={vocabulary.busy}
                        onClick={() => void vocabulary.deleteEntry(entry.publicId)}
                        className="text-[var(--muted-foreground)] hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive)]"
                      >
                        <Trash2 className="size-3.5" />
                        Delete
                      </Button>
                    </div>
                  </article>
                </Reveal>
              </li>
            );
          })}
        </ul>
      )}

      {vocabulary.nextCursor !== null && (
        <div className="flex justify-center pt-2">
          <Button
            variant="secondary"
            disabled={vocabulary.loading || vocabulary.busy}
            onClick={() => void vocabulary.loadMore()}
          >
            Load more
          </Button>
        </div>
      )}
    </section>
  );
}
