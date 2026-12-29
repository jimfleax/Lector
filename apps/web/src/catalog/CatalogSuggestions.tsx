import type {
  BookFormat,
  CatalogBookDto,
  CatalogSourceStatus,
  CatalogSuggestionsSort,
} from "@lector/contracts";
import { type FormEvent, useId, useState } from "react";
import { Button } from "../components/ui/button.js";
import { Input } from "../components/ui/input.js";
import { StaggerItem, StaggerList } from "../components/ui/motion-primitives.js";
import { Skeleton } from "../components/ui/skeleton.js";
import { cn } from "../lib/utils.js";
import { CatalogBookCard } from "./CatalogBookCard.js";
import type { CatalogSuggestionsParams } from "./catalog-api.js";
import { formatCatalogSourcesStatus } from "./useCatalog.js";

export interface CatalogSuggestionsProps {
  readonly items: readonly CatalogBookDto[];
  readonly sourcesStatus: readonly CatalogSourceStatus[];
  readonly loading: boolean;
  readonly importingId?: string | null;
  readonly error: string | null;
  readonly onLoadSuggestions: (filter: CatalogSuggestionsParams) => void;
  readonly onAddToLibrary: (book: CatalogBookDto, preferredFormat?: BookFormat) => void;
}

const selectClassName = cn(
  "h-9.5 w-full rounded-[12px] border border-transparent bg-[var(--surface-soft)] px-3",
  "font-sans text-[0.875rem] text-[var(--foreground)] outline-none",
  "transition-[background-color,border-color,box-shadow] duration-150",
  "hover:bg-[var(--surface-hover)]",
  "focus-visible:border-[var(--ns-accent)]/40 focus-visible:bg-[var(--background)] focus-visible:ring-2 focus-visible:ring-[var(--ns-accent)]/25",
);

export function CatalogSuggestions({
  items,
  sourcesStatus,
  loading,
  importingId = null,
  error,
  onLoadSuggestions,
  onAddToLibrary,
}: CatalogSuggestionsProps) {
  const [topics, setTopics] = useState("");
  const [languages, setLanguages] = useState("");
  const [formats, setFormats] = useState("");
  const [sort, setSort] = useState<CatalogSuggestionsSort>("relevance");
  const topicId = useId();
  const languageId = useId();

  const statusBanner = formatCatalogSourcesStatus(sourcesStatus);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onLoadSuggestions({
      ...(topics.trim() ? { topics: topics.trim() } : {}),
      ...(languages.trim() ? { languages: languages.trim() } : {}),
      ...(formats.trim() ? { formats: formats.trim() } : {}),
      sort,
    });
  }

  return (
    <section aria-label="Catalog suggestions" className="flex flex-col gap-5">
      <h3
        className="m-0 text-[1.5rem] font-medium leading-[1.2] tracking-[-0.01em] text-[var(--foreground)]"
        style={{ fontFamily: "var(--font-serif)" }}
      >
        Catalog suggestions
      </h3>

      <form
        onSubmit={handleSubmit}
        className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1.4fr_0.8fr_0.8fr_0.9fr_auto]"
      >
        <label
          htmlFor={topicId}
          className="flex flex-col gap-1.5 font-sans text-[0.8125rem] font-medium text-[var(--muted-foreground)]"
        >
          <span>Topic</span>
          <Input
            id={topicId}
            type="text"
            value={topics}
            onChange={(event) => setTopics(event.target.value)}
            placeholder="fiction, science"
          />
        </label>

        <label
          htmlFor={languageId}
          className="flex flex-col gap-1.5 font-sans text-[0.8125rem] font-medium text-[var(--muted-foreground)]"
        >
          <span>Language</span>
          <Input
            id={languageId}
            type="text"
            value={languages}
            onChange={(event) => setLanguages(event.target.value)}
            placeholder="en"
          />
        </label>

        <label className="flex flex-col gap-1.5 font-sans text-[0.8125rem] font-medium text-[var(--muted-foreground)]">
          <span>Format</span>
          <select
            value={formats}
            onChange={(event) => setFormats(event.target.value)}
            className={selectClassName}
          >
            <option value="">Any</option>
            <option value="epub">EPUB</option>
            <option value="pdf">PDF</option>
            <option value="txt">TXT</option>
            <option value="html">HTML</option>
          </select>
        </label>

        <label className="flex flex-col gap-1.5 font-sans text-[0.8125rem] font-medium text-[var(--muted-foreground)]">
          <span>Sort</span>
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value as CatalogSuggestionsSort)}
            className={selectClassName}
          >
            <option value="relevance">Relevance</option>
            <option value="popular">Popular</option>
            <option value="newest">Newest</option>
            <option value="random">Random</option>
          </select>
        </label>

        <Button type="submit" disabled={loading} className="w-full lg:w-auto">
          Apply filters
        </Button>
      </form>

      {statusBanner ? (
        <p
          role="status"
          className="m-0 rounded-[12px] bg-[var(--warning-soft)] px-3.5 py-2.5 font-sans text-[0.8125rem] text-[var(--warning)]"
        >
          {statusBanner}
        </p>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="m-0 rounded-[12px] bg-[var(--destructive-soft)] px-3.5 py-2.5 font-sans text-[0.8125rem] text-[var(--destructive)]"
        >
          {error}
        </p>
      ) : null}

      {loading && items.length === 0 ? (
        <div className="flex flex-col gap-3">
          <p className="sr-only">Loading suggestions...</p>
          <Skeleton className="h-[104px] w-full rounded-[14px]" />
          <Skeleton className="h-[104px] w-full rounded-[14px]" />
        </div>
      ) : null}

      {!loading && !error && items.length === 0 ? (
        <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
          No catalog suggestions found.
        </p>
      ) : null}

      {items.length > 0 ? (
        <StaggerList className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {items.map((book) => (
            <StaggerItem key={book.catalogId} className="h-full">
              <CatalogBookCard
                book={book}
                importing={importingId === book.catalogId}
                onAddToLibrary={onAddToLibrary}
              />
            </StaggerItem>
          ))}
        </StaggerList>
      ) : null}
    </section>
  );
}
