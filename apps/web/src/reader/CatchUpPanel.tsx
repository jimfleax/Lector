import {
  ArrowUpRight,
  BookMarked,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button.js";
import { Input } from "@/components/ui/input.js";
import { Separator } from "@/components/ui/separator.js";
import { Textarea } from "@/components/ui/textarea.js";
import { cn } from "@/lib/utils.js";
import {
  GLOSSARY_CATEGORIES,
  type GlossaryCategory,
  type GlossaryEntry,
  addGlossaryEntry,
  clampProgress,
  deleteGlossaryEntry,
  listGlossaryEntries,
  updateGlossaryEntry,
} from "./catchup-glossary-store.js";
import {
  type MatchRange,
  type SearchableSegment,
  type SpoilerFreeMatch,
  searchSpoilerFree,
} from "./spoiler-free-search.js";

export interface CatchUpPanelProps {
  readonly bookId: string;
  readonly currentProgress: number;
  readonly segments?: ReadonlyArray<SearchableSegment> | undefined;
  readonly excludeEqualProgress?: boolean | undefined;
  readonly onJumpToMatch?: ((match: SpoilerFreeMatch) => void) | undefined;
  readonly storage?: Storage | null | undefined;
  readonly initialQuery?: string | undefined;
  readonly className?: string | undefined;
}

function formatProgressPercent(progress: number): string {
  return `${Math.round(clampProgress(progress) * 100)}%`;
}

function renderHighlightedSnippet(snippet: string, ranges: ReadonlyArray<MatchRange>): ReactNode {
  if (ranges.length === 0) {
    return snippet;
  }
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start < cursor) continue;
    if (range.start > cursor) {
      nodes.push(snippet.slice(cursor, range.start));
    }
    nodes.push(
      <mark
        key={`${range.start}-${range.end}`}
        className="rounded-[3px] bg-[var(--reader-accent-soft,var(--surface-soft))] px-0.5 font-medium text-[var(--reader-accent,var(--ns-accent))]"
      >
        {snippet.slice(range.start, range.end)}
      </mark>,
    );
    cursor = range.end;
  }
  if (cursor < snippet.length) {
    nodes.push(snippet.slice(cursor));
  }
  return nodes;
}

function getCategoryLabel(category: GlossaryCategory): string {
  return GLOSSARY_CATEGORIES.find((item) => item.id === category)?.label ?? "Other";
}

function GlossaryCategoryPills({
  value,
  onChange,
  legend,
}: {
  readonly value: GlossaryCategory;
  readonly onChange: (next: GlossaryCategory) => void;
  readonly legend: string;
}) {
  return (
    <fieldset aria-label={legend} className="m-0 flex flex-wrap gap-1 border-0 p-0">
      {GLOSSARY_CATEGORIES.map((cat) => (
        <button
          key={cat.id}
          type="button"
          aria-pressed={value === cat.id}
          onClick={() => onChange(cat.id)}
          className={cn(
            "cursor-pointer rounded-full border px-2 py-0.5 text-[0.6875rem]",
            value === cat.id
              ? "border-[var(--reader-accent-ring,var(--border))] bg-[var(--reader-accent-soft)] text-[var(--reader-accent)]"
              : "border-[var(--reader-border)] bg-transparent text-[var(--reader-muted)]",
          )}
        >
          {cat.label}
        </button>
      ))}
    </fieldset>
  );
}

export function CatchUpPanel({
  bookId,
  currentProgress,
  segments = [],
  excludeEqualProgress = false,
  onJumpToMatch,
  storage,
  initialQuery = "",
  className,
}: CatchUpPanelProps) {
  const safeProgress = clampProgress(currentProgress);
  const progressPct = formatProgressPercent(safeProgress);

  const [query, setQuery] = useState(initialQuery);
  const [categoryFilter, setCategoryFilter] = useState<GlossaryCategory | "all">("all");
  const [storageError, setStorageError] = useState<string | null>(null);
  const [entries, setEntries] = useState<GlossaryEntry[]>(() =>
    listGlossaryEntries(bookId, {
      maxProgress: safeProgress,
      excludeEqualProgress,
      category: "all",
      query: "",
      storage,
    }),
  );

  useEffect(() => {
    setEntries(
      listGlossaryEntries(bookId, {
        maxProgress: safeProgress,
        excludeEqualProgress,
        category: categoryFilter,
        query: "",
        storage,
      }),
    );
  }, [bookId, safeProgress, excludeEqualProgress, categoryFilter, storage]);

  const reloadEntries = () => {
    setEntries(
      listGlossaryEntries(bookId, {
        maxProgress: safeProgress,
        excludeEqualProgress,
        category: categoryFilter,
        query: "",
        storage,
      }),
    );
  };

  const [isAdding, setIsAdding] = useState(false);
  const [draftTerm, setDraftTerm] = useState("");
  const [draftCategory, setDraftCategory] = useState<GlossaryCategory>("character");
  const [draftNote, setDraftNote] = useState("");
  const [draftFirstSeenLabel, setDraftFirstSeenLabel] = useState<string | undefined>(undefined);
  const [draftFirstSeenProgress, setDraftFirstSeenProgress] = useState<number | undefined>(
    undefined,
  );

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTerm, setEditTerm] = useState("");
  const [editCategory, setEditCategory] = useState<GlossaryCategory>("character");
  const [editNote, setEditNote] = useState("");

  const searchResult = useMemo(
    () =>
      searchSpoilerFree(segments, query, safeProgress, {
        excludeEqualProgress,
        contextChars: 64,
        maxResults: 40,
      }),
    [segments, query, safeProgress, excludeEqualProgress],
  );

  const openAddForm = (prefill?: { term?: string; label?: string; progress?: number }) => {
    setStorageError(null);
    setEditingId(null);
    setDraftTerm(prefill?.term ?? query.trim());
    setDraftCategory("character");
    setDraftNote("");
    setDraftFirstSeenLabel(prefill?.label);
    setDraftFirstSeenProgress(prefill?.progress ?? safeProgress);
    setIsAdding(true);
  };

  const handleAddSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setStorageError(null);
    const created = addGlossaryEntry(
      {
        bookId,
        term: draftTerm,
        category: draftCategory,
        note: draftNote,
        firstSeenProgress: draftFirstSeenProgress ?? safeProgress,
        firstSeenLabel: draftFirstSeenLabel,
      },
      storage,
    );
    if (created) {
      setIsAdding(false);
      setDraftTerm("");
      setDraftNote("");
      setDraftFirstSeenLabel(undefined);
      setDraftFirstSeenProgress(undefined);
      reloadEntries();
      return;
    }
    setStorageError(
      "Couldn’t save glossary entry on this device. Storage may be full or disabled.",
    );
  };

  const startEdit = (entry: GlossaryEntry) => {
    setStorageError(null);
    setIsAdding(false);
    setEditingId(entry.id);
    setEditTerm(entry.term);
    setEditCategory(entry.category);
    setEditNote(entry.note);
  };

  const handleEditSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingId) return;
    setStorageError(null);
    const updated = updateGlossaryEntry(
      bookId,
      editingId,
      {
        term: editTerm,
        category: editCategory,
        note: editNote,
      },
      storage,
    );
    if (updated) {
      setEditingId(null);
      reloadEntries();
      return;
    }
    setStorageError(
      "Couldn’t update glossary entry on this device. Storage may be full or disabled.",
    );
  };

  const handleDelete = (id: string) => {
    setStorageError(null);
    if (deleteGlossaryEntry(bookId, id, storage)) {
      if (editingId === id) {
        setEditingId(null);
      }
      reloadEntries();
      return;
    }
    setStorageError(
      "Couldn’t remove glossary entry on this device. Storage may be full or disabled.",
    );
  };

  const hasQuery = searchResult.query.length > 0;

  return (
    <div
      data-slot="catchup-panel"
      className={cn("flex h-full flex-col gap-4 font-sans text-[var(--reader-ink)]", className)}
    >
      {/* Spoiler-free shield badge */}
      <div className="flex items-center justify-between gap-2">
        <span
          data-slot="spoiler-shield-badge"
          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--reader-accent-ring,var(--border))] bg-[var(--reader-accent-soft,var(--surface-soft))] px-2.5 py-1 text-[0.6875rem] font-medium text-[var(--reader-accent,var(--ns-accent))]"
        >
          <ShieldCheck className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span>Spoiler-free up to {progressPct}</span>
        </span>
      </div>

      {/* Offline search input */}
      <div className="relative flex items-center">
        <Search
          className="pointer-events-none absolute left-2.5 size-3.5 text-[var(--reader-muted)]"
          strokeWidth={1.75}
          aria-hidden="true"
        />
        <Input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search character, place, or term…"
          aria-label="Search earlier mentions"
          className="h-9 rounded-[10px] border-[var(--reader-border)] bg-[var(--reader-surface)] pl-8 pr-8 text-[0.8125rem] text-[var(--reader-ink)] placeholder:text-[var(--reader-muted)] focus-visible:border-[var(--reader-accent)]"
        />
        {query.length > 0 && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => setQuery("")}
            className="absolute right-2 flex size-5 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-[var(--reader-muted)] hover:text-[var(--reader-ink)]"
          >
            <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Search mentions section */}
      {hasQuery && (
        <section aria-label="Earlier mentions" className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="m-0 text-[0.6875rem] font-semibold uppercase tracking-[0.06em] text-[var(--reader-muted)]">
              Earlier mentions ({searchResult.totalSafeMatches})
            </h3>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => openAddForm({ term: searchResult.query, progress: safeProgress })}
              className="h-6 gap-1 rounded-[7px] px-2 text-[0.6875rem] text-[var(--reader-accent)] hover:bg-[var(--reader-accent-soft)]"
            >
              <Plus className="size-3" strokeWidth={1.75} aria-hidden="true" />
              <span>Add to glossary</span>
            </Button>
          </div>

          {searchResult.results.length > 0 ? (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {searchResult.results.map((match) => (
                <li
                  key={match.segmentId}
                  className="flex flex-col gap-1.5 rounded-[12px] border border-[var(--reader-border)] bg-[var(--reader-surface)] p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[0.75rem] font-medium text-[var(--reader-ink)]">
                      {match.label}
                    </span>
                    <span className="shrink-0 text-[0.6875rem] tabular-nums text-[var(--reader-muted)]">
                      {formatProgressPercent(match.progress)}
                    </span>
                  </div>
                  <p className="m-0 font-display text-[0.875rem] leading-snug text-[var(--reader-ink)]">
                    {renderHighlightedSnippet(match.snippet, match.matchRanges)}
                  </p>
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-[0.6875rem] text-[var(--reader-muted)]">
                      {match.matchCount === 1 ? "1 mention" : `${match.matchCount} mentions`}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          openAddForm({
                            term: searchResult.query,
                            label: match.label,
                            progress: match.progress,
                          })
                        }
                        className="h-6 gap-1 rounded-[7px] px-1.5 text-[0.6875rem] text-[var(--reader-muted)] hover:text-[var(--reader-ink)]"
                      >
                        <Plus className="size-3" strokeWidth={1.75} aria-hidden="true" />
                        <span>Glossary</span>
                      </Button>
                      {onJumpToMatch && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => onJumpToMatch(match)}
                          className="h-6 gap-1 rounded-[7px] px-2 text-[0.6875rem]"
                        >
                          <span>Jump</span>
                          <ArrowUpRight className="size-3" strokeWidth={1.75} aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 rounded-[12px] border border-dashed border-[var(--reader-border)] bg-[var(--reader-surface)]/50 p-3 text-[0.8125rem] text-[var(--reader-muted)]">
              No mentions of &ldquo;{searchResult.query}&rdquo; found before {progressPct}.
            </p>
          )}

          {searchResult.hiddenMatchCount > 0 && (
            <p
              data-slot="hidden-spoiler-count"
              className="m-0 flex items-center gap-1.5 rounded-[10px] bg-[var(--reader-surface)] px-2.5 py-2 text-[0.6875rem] text-[var(--reader-muted)]"
            >
              <ShieldCheck
                className="size-3.5 shrink-0 text-[var(--reader-accent)]"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span>
                {searchResult.hiddenMatchCount === 1
                  ? "1 later mention hidden to stay spoiler-free."
                  : `${searchResult.hiddenMatchCount} later mentions hidden to stay spoiler-free.`}
              </span>
            </p>
          )}
        </section>
      )}

      {!hasQuery && segments.length === 0 && (
        <p className="m-0 text-[0.75rem] leading-relaxed text-[var(--reader-muted)]">
          Keep private notes on characters, places, and concepts as you read — saved only on this
          device and filtered to your current position.
        </p>
      )}

      <Separator className="bg-[var(--reader-border)]" />

      {/* Personal Glossary section */}
      <section aria-label="Personal glossary" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <BookMarked
              className="size-3.5 text-[var(--reader-accent)]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <h3 className="m-0 text-[0.6875rem] font-semibold uppercase tracking-[0.06em] text-[var(--reader-muted)]">
              Personal Glossary ({entries.length})
            </h3>
          </div>
          {!isAdding && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => openAddForm()}
              className="h-7 gap-1 rounded-[8px] px-2 text-[0.75rem]"
            >
              <Plus className="size-3" strokeWidth={1.75} aria-hidden="true" />
              <span>Add</span>
            </Button>
          )}
        </div>

        {/* Category filter pills */}
        <fieldset
          aria-label="Glossary categories"
          className="m-0 flex flex-wrap gap-1.5 border-0 p-0"
        >
          {([{ id: "all", label: "All" }, ...GLOSSARY_CATEGORIES] as const).map((cat) => {
            const active = categoryFilter === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                aria-pressed={active}
                onClick={() => setCategoryFilter(cat.id)}
                className={cn(
                  "cursor-pointer rounded-full border px-2.5 py-1 text-[0.6875rem] font-medium transition-colors",
                  active
                    ? "border-[var(--reader-accent-ring,var(--border))] bg-[var(--reader-accent-soft)] text-[var(--reader-accent)]"
                    : "border-[var(--reader-border)] bg-transparent text-[var(--reader-muted)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)]",
                )}
              >
                {cat.label}
              </button>
            );
          })}
        </fieldset>

        {storageError && (
          <p
            role="alert"
            className="m-0 rounded-[10px] bg-[var(--destructive-soft)] px-2.5 py-2 text-[0.75rem] text-[var(--destructive)]"
          >
            {storageError}
          </p>
        )}

        {/* Inline Add form */}
        {isAdding && (
          <form
            onSubmit={handleAddSubmit}
            className="flex flex-col gap-2.5 rounded-[12px] border border-[var(--reader-accent-ring,var(--border))] bg-[var(--reader-surface)] p-3"
          >
            <Input
              value={draftTerm}
              onChange={(event) => setDraftTerm(event.target.value)}
              placeholder="Term or character name"
              aria-label="Glossary term"
              required
              className="h-8 rounded-[8px] border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[0.8125rem]"
            />
            <GlossaryCategoryPills
              value={draftCategory}
              onChange={setDraftCategory}
              legend="Entry category"
            />
            <Textarea
              value={draftNote}
              onChange={(event) => setDraftNote(event.target.value)}
              placeholder="Who or what is this? (Spoiler-free note)"
              aria-label="Glossary note"
              rows={2}
              className="rounded-[8px] border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[0.8125rem]"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[0.6875rem] text-[var(--reader-muted)]">
                Saved at {formatProgressPercent(draftFirstSeenProgress ?? safeProgress)}
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setIsAdding(false)}
                  className="h-7 rounded-[8px] px-2 text-[0.75rem]"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={draftTerm.trim().length === 0}
                  className="h-7 rounded-[8px] px-2.5 text-[0.75rem]"
                >
                  Save
                </Button>
              </div>
            </div>
          </form>
        )}

        {/* Glossary entries list */}
        {entries.length > 0 ? (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {entries.map((entry) =>
              editingId === entry.id ? (
                <li
                  key={entry.id}
                  className="rounded-[12px] border border-[var(--reader-accent-ring,var(--border))] bg-[var(--reader-surface)] p-3"
                >
                  <form onSubmit={handleEditSubmit} className="flex flex-col gap-2">
                    <Input
                      value={editTerm}
                      onChange={(event) => setEditTerm(event.target.value)}
                      aria-label="Edit glossary term"
                      required
                      className="h-8 rounded-[8px] border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[0.8125rem]"
                    />
                    <GlossaryCategoryPills
                      value={editCategory}
                      onChange={setEditCategory}
                      legend="Edit entry category"
                    />
                    <Textarea
                      value={editNote}
                      onChange={(event) => setEditNote(event.target.value)}
                      aria-label="Edit glossary note"
                      rows={2}
                      className="rounded-[8px] border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[0.8125rem]"
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setEditingId(null)}
                        className="h-7 rounded-[8px] px-2 text-[0.75rem]"
                      >
                        Cancel
                      </Button>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={editTerm.trim().length === 0}
                        className="h-7 rounded-[8px] px-2.5 text-[0.75rem]"
                      >
                        Update
                      </Button>
                    </div>
                  </form>
                </li>
              ) : (
                <li
                  key={entry.id}
                  className="flex flex-col gap-1.5 rounded-[12px] border border-[var(--reader-border)] bg-[var(--reader-surface)] p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate text-[0.8125rem] font-semibold text-[var(--reader-ink)]">
                        {entry.term}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5 text-[0.6875rem] text-[var(--reader-muted)]">
                        <span>{getCategoryLabel(entry.category)}</span>
                        {entry.firstSeenProgress !== undefined && (
                          <span>· Seen at {formatProgressPercent(entry.firstSeenProgress)}</span>
                        )}
                        {entry.firstSeenLabel && <span>· {entry.firstSeenLabel}</span>}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        aria-label={`Edit ${entry.term}`}
                        onClick={() => startEdit(entry)}
                        className="flex size-6 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent p-0 text-[var(--reader-muted)] hover:bg-[var(--reader-canvas)] hover:text-[var(--reader-ink)]"
                      >
                        <Pencil className="size-3" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${entry.term}`}
                        onClick={() => handleDelete(entry.id)}
                        className="flex size-6 cursor-pointer items-center justify-center rounded-[6px] border-0 bg-transparent p-0 text-[var(--reader-muted)] hover:bg-[var(--reader-canvas)] hover:text-[var(--destructive)]"
                      >
                        <Trash2 className="size-3" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  {entry.note && (
                    <p className="m-0 text-[0.8125rem] leading-relaxed text-[var(--reader-ink)]">
                      {entry.note}
                    </p>
                  )}
                </li>
              ),
            )}
          </ul>
        ) : (
          <div className="flex flex-col items-start gap-2 rounded-[12px] border border-dashed border-[var(--reader-border)] bg-[var(--reader-surface)]/50 p-3.5">
            <p className="m-0 text-[0.8125rem] leading-relaxed text-[var(--reader-muted)]">
              {categoryFilter === "all"
                ? "No glossary entries yet. Add characters, places, or terms to keep track without spoilers."
                : `No ${getCategoryLabel(categoryFilter).toLocaleLowerCase()} entries yet.`}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
