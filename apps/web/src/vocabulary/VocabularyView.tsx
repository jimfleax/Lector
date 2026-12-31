import type { VocabReviewStatus, VocabularyEntry } from "@lector/contracts";
import { MAX_VOCAB_NOTE_LENGTH, VOCAB_REVIEW_STATUSES } from "@lector/domain";
import { BookMarked, Copy, Pencil, RefreshCw, Search, Tag, Trash2 } from "lucide-react";
import { type FormEvent, type MouseEvent, useState } from "react";
import { Badge } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import {
  type ContextMenuItemDef,
  shouldAllowNativeContextMenu,
  useContextMenu,
} from "../components/ui/context-menu.js";
import { Input } from "../components/ui/input.js";
import { Reveal } from "../components/ui/motion-primitives.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.js";
import { Skeleton } from "../components/ui/skeleton.js";
import { Textarea } from "../components/ui/textarea.js";
import { ToggleGroup, ToggleGroupItem } from "../components/ui/toggle-group.js";
import type { VocabularyApiClient } from "./api.js";
import { type UseVocabularyResult, useVocabulary } from "./useVocabulary.js";
import { copyTextToClipboard } from "../lib/clipboard.js";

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

  const { openContextMenu } = useContextMenu();
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [draftNote, setDraftNote] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const hasActiveFilters = Boolean(
    vocabulary.q.trim() !== "" || vocabulary.reviewStatus !== undefined,
  );

  const handleClearFilters = () => {
    vocabulary.setQuery("");
    vocabulary.setReviewStatus(undefined);
    void vocabulary.refresh({ q: "", reviewStatus: undefined });
  };

  const handleVocabContextMenu = (event: MouseEvent<HTMLElement>, entry: VocabularyEntry) => {
    if (shouldAllowNativeContextMenu(event.target)) {
      return;
    }
    const items: ContextMenuItemDef[] = [
      {
        kind: "action",
        id: `vocab-edit-note-${entry.publicId}`,
        label: "Edit note",
        icon: <Pencil className="size-4" strokeWidth={1.9} />,
        disabled: vocabulary.busy,
        onSelect: () => handleStartEditNote(entry),
      },
      {
        kind: "action",
        id: `vocab-copy-term-${entry.publicId}`,
        label: "Copy term",
        icon: <Copy className="size-4" strokeWidth={1.9} />,
        onSelect: () => {
          void copyTextToClipboard(entry.term);
        },
      },
      ...(entry.context
        ? [
            {
              kind: "action" as const,
              id: `vocab-copy-context-${entry.publicId}`,
              label: "Copy context",
              icon: <Copy className="size-4" strokeWidth={1.9} />,
              onSelect: () => {
                if (entry.context) {
                  void copyTextToClipboard(entry.context);
                }
              },
            },
          ]
        : []),
      ...(entry.aiDefinition
        ? [
            {
              kind: "action" as const,
              id: `vocab-copy-definition-${entry.publicId}`,
              label: "Copy AI definition",
              icon: <Copy className="size-4" strokeWidth={1.9} />,
              onSelect: () => {
                if (entry.aiDefinition) {
                  void copyTextToClipboard(entry.aiDefinition);
                }
              },
            },
          ]
        : []),
      {
        kind: "submenu",
        id: `vocab-status-${entry.publicId}`,
        label: "Set status",
        icon: <Tag className="size-4" strokeWidth={1.9} />,
        disabled: vocabulary.busy,
        items: VOCAB_REVIEW_STATUSES.map((status) => ({
          kind: "action" as const,
          id: `vocab-status-${entry.publicId}-${status}`,
          label: status.charAt(0).toUpperCase() + status.slice(1),
          checked: entry.reviewStatus === status,
          onSelect: () => handleToggleStatus(entry, status),
        })),
      },
      { kind: "separator", id: `vocab-sep-${entry.publicId}` },
      {
        kind: "action",
        id: `vocab-delete-${entry.publicId}`,
        label: "Delete",
        icon: <Trash2 className="size-4" strokeWidth={1.9} />,
        destructive: true,
        disabled: vocabulary.busy,
        onSelect: () => {
          void vocabulary.deleteEntry(entry.publicId);
        },
      },
    ];
    openContextMenu(event, { items, label: "Vocabulary actions" });
  };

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
      className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 py-1 sm:gap-10 sm:py-4"
    >
      <Reveal duration={0.32} yOffset={6}>
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <h2 className="m-0 font-serif text-[clamp(1.5rem,3.3vw,2.75rem)] font-normal leading-[1.08] tracking-[-0.015em] text-[var(--foreground)]">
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
              <Select
                value={vocabulary.reviewStatus ?? "__all__"}
                onValueChange={(value) =>
                  handleFilterStatusChange(value === "__all__" ? "" : value)
                }
              >
                <SelectTrigger
                  id="vocab-filter-status"
                  aria-label="Status"
                  className="min-w-0 flex-1 font-medium capitalize sm:w-[8.5rem] sm:flex-none"
                >
                  <SelectValue placeholder="All" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All</SelectItem>
                  {VOCAB_REVIEW_STATUSES.map((status) => (
                    <SelectItem key={status} value={status} className="capitalize">
                      {status}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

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
          className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-[var(--destructive-soft)] px-4 py-3 font-sans text-[0.875rem] text-[var(--destructive)]"
        >
          <span>{vocabulary.errorMessage}</span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={vocabulary.loading || vocabulary.refreshing}
            onClick={() => void vocabulary.refresh()}
          >
            Try again
          </Button>
        </div>
      )}

      {vocabulary.loading && vocabulary.entries.length === 0 ? (
        <div className="grid grid-cols-1 gap-4 2xl:grid-cols-2" aria-busy="true">
          <span className="sr-only">Loading vocabulary…</span>
          {[0, 1, 2, 3].map((index) => (
            <div
              key={index}
              className="flex flex-col gap-3 rounded-[16px] bg-[var(--surface-soft)] px-4 py-4 sm:gap-4 sm:rounded-[20px] sm:px-6 sm:py-6"
            >
              <div className="flex items-center gap-2.5">
                <Skeleton className="h-7 w-32" />
                <Skeleton className="h-5 w-10 rounded-full" />
              </div>
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-4/5" />
              <div className="flex items-center justify-between pt-1">
                <Skeleton className="h-8 w-44 rounded-full" />
                <Skeleton className="h-8 w-16 rounded-[12px]" />
              </div>
            </div>
          ))}
        </div>
      ) : vocabulary.entries.length === 0 && vocabulary.errorMessage === null ? (
        <Reveal delay={0.06} duration={0.34} yOffset={6}>
          <div className="flex flex-col items-center gap-3 rounded-[16px] bg-[var(--surface-soft)] px-4 py-10 text-center sm:rounded-[20px] sm:px-6 sm:py-14">
            <BookMarked
              aria-hidden="true"
              className="size-6 text-[var(--muted-foreground)] opacity-70"
            />
            <p className="m-0 font-serif text-[1.375rem] font-normal text-[var(--foreground)]">
              {hasActiveFilters ? "No matching vocabulary entries." : "No vocabulary entries yet."}
            </p>
            <p className="m-0 max-w-sm font-sans text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]">
              {hasActiveFilters
                ? "Try adjusting your search or status filter."
                : "Select a word while reading to keep it here alongside its context and notes."}
            </p>
            {hasActiveFilters && (
              <Button type="button" variant="secondary" size="sm" onClick={handleClearFilters}>
                Clear filters
              </Button>
            )}
          </div>
        </Reveal>
      ) : vocabulary.entries.length === 0 ? null : (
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
                  <article
                    onContextMenu={(event) => handleVocabContextMenu(event, entry)}
                    className="flex h-full flex-col gap-3 rounded-[16px] bg-[var(--surface-soft)] px-4 py-4 transition-colors duration-150 hover:bg-[var(--surface-hover)] sm:gap-4 sm:rounded-[20px] sm:px-6 sm:py-6"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="flex flex-wrap items-baseline gap-2.5">
                        <strong
                          data-selectable="true"
                          className="select-text font-serif text-[1.5rem] font-medium leading-[1.2] tracking-[-0.01em] text-[var(--foreground)]"
                        >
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
                          saved as: {entry.normalizedTerm}
                        </span>
                      )}
                    </div>

                    {entry.context && (
                      <blockquote
                        data-selectable="true"
                        className="m-0 select-text border-l-2 border-[var(--ns-accent)]/35 pl-3.5 font-serif text-[1.0625rem] italic leading-[1.55] text-[var(--foreground)]/85"
                      >
                        {entry.context}
                      </blockquote>
                    )}

                    {entry.aiDefinition && (
                      <div className="flex flex-col gap-1.5 rounded-[12px] bg-[var(--background)]/75 px-3.5 py-3 dark:bg-[var(--background)]/45">
                        <Badge variant="warning">AI definition (unverified)</Badge>
                        <p
                          data-selectable="true"
                          className="m-0 select-text font-sans text-[0.875rem] leading-[1.55] text-[var(--muted-foreground)]"
                        >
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
                          <p
                            data-selectable="true"
                            className="m-0 select-text font-sans text-[0.875rem] leading-[1.55] text-[var(--foreground)]/90"
                          >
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
                      <ToggleGroup
                        type="single"
                        aria-label={`Status for ${entry.term}`}
                        value={entry.reviewStatus}
                        disabled={vocabulary.busy}
                        onValueChange={(value) => {
                          if (value) {
                            handleToggleStatus(entry, value as VocabReviewStatus);
                          }
                        }}
                        className="max-w-full flex-wrap bg-[var(--background)]/70 dark:bg-[var(--background)]/40"
                      >
                        {VOCAB_REVIEW_STATUSES.map((status) => (
                          <ToggleGroupItem key={status} value={status} className="capitalize">
                            {status}
                          </ToggleGroupItem>
                        ))}
                      </ToggleGroup>

                      {confirmDeleteId === entry.publicId ? (
                        <fieldset
                          aria-label={`Confirm delete ${entry.term}`}
                          className="m-0 inline-flex items-center gap-1 rounded-[10px] border-0 bg-[var(--destructive-soft)] px-2.5 py-1"
                        >
                          <span className="font-sans text-[0.75rem] font-medium text-[var(--destructive)]">
                            Delete?
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={vocabulary.busy}
                            onClick={() => setConfirmDeleteId(null)}
                            className="h-6 px-2 text-[0.75rem] text-[var(--foreground)]"
                          >
                            Cancel
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={vocabulary.busy}
                            onClick={() => {
                              setConfirmDeleteId(null);
                              void vocabulary.deleteEntry(entry.publicId);
                            }}
                            className="h-6 px-2 text-[0.75rem] font-semibold text-[var(--destructive)] hover:bg-[var(--destructive)]/15"
                          >
                            Confirm
                          </Button>
                        </fieldset>
                      ) : (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={vocabulary.busy}
                          onClick={() => setConfirmDeleteId(entry.publicId)}
                          className="text-[var(--muted-foreground)] hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive)]"
                        >
                          <Trash2 className="size-3.5" />
                          Delete
                        </Button>
                      )}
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
            disabled={Boolean(vocabulary.loadingMore) || vocabulary.busy}
            onClick={() => void vocabulary.loadMore()}
          >
            {vocabulary.loadingMore ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}
    </section>
  );
}
