import type { BookFormat, CatalogBookDto, CatalogSourceStatus } from "@lector/contracts";
import { type FormEvent, useId, useState } from "react";
import { Button } from "../components/ui/button.js";
import { Input } from "../components/ui/input.js";
import { StaggerItem, StaggerList } from "../components/ui/motion-primitives.js";
import { Skeleton } from "../components/ui/skeleton.js";
import { cn } from "../lib/utils.js";
import { CatalogBookCard } from "./CatalogBookCard.js";
import type { CatalogSearchParams } from "./catalog-api.js";
import { formatCatalogSourcesStatus } from "./useCatalog.js";

export interface CatalogSearchPanelProps {
  readonly items: readonly CatalogBookDto[];
  readonly sourcesStatus: readonly CatalogSourceStatus[];
  readonly loading: boolean;
  readonly importingId?: string | null;
  readonly error: string | null;
  readonly onSearch: (query: CatalogSearchParams) => void;
  readonly onAddToLibrary: (book: CatalogBookDto, preferredFormat?: BookFormat) => void;
}

const selectClassName = cn(
  "h-9.5 w-full rounded-[12px] border border-transparent bg-[var(--surface-soft)] px-3",
  "font-sans text-[0.875rem] text-[var(--foreground)] outline-none",
  "transition-[background-color,border-color,box-shadow] duration-150",
  "hover:bg-[var(--surface-hover)]",
  "focus-visible:border-[var(--ns-accent)]/40 focus-visible:bg-[var(--background)] focus-visible:ring-2 focus-visible:ring-[var(--ns-accent)]/25",
);

export function CatalogSearchPanel({
  items,
  sourcesStatus,
  loading,
  importingId = null,
  error,
  onSearch,
  onAddToLibrary,
}: CatalogSearchPanelProps) {
  const [q, setQ] = useState("");
  const [languages, setLanguages] = useState("");
  const [formats, setFormats] = useState("");
  const [publicDomainOnly, setPublicDomainOnly] = useState(false);
  const searchId = useId();
  const languageId = useId();

  const statusBanner = formatCatalogSourcesStatus(sourcesStatus);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedQ = q.trim();
    if (trimmedQ.length < 2) {
      return;
    }
    onSearch({
      q: trimmedQ,
      ...(languages.trim() ? { languages: languages.trim() } : {}),
      ...(formats.trim() ? { formats: formats.trim() } : {}),
      publicDomainOnly,
    });
  }

  return (
    <section aria-label="Catalog search" className="flex flex-col gap-5">
      <h3
        className="m-0 text-[1.5rem] font-medium leading-[1.2] tracking-[-0.01em] text-[var(--foreground)]"
        style={{ fontFamily: "var(--font-serif)" }}
      >
        Search catalog
      </h3>

      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1.6fr_0.8fr_0.8fr_auto]">
          <label
            htmlFor={searchId}
            className="flex flex-col gap-1.5 font-sans text-[0.8125rem] font-medium text-[var(--muted-foreground)]"
          >
            <span>Search</span>
            <Input
              id={searchId}
              type="search"
              value={q}
              onChange={(event) => setQ(event.target.value)}
              placeholder="Title, author, or topic"
              minLength={2}
              required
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

          <Button type="submit" disabled={loading} className="w-full lg:w-auto">
            Search
          </Button>
        </div>

        <label className="inline-flex w-fit cursor-pointer items-center gap-2 font-sans text-[0.8125rem] text-[var(--muted-foreground)] select-none">
          <input
            type="checkbox"
            checked={publicDomainOnly}
            onChange={(event) => setPublicDomainOnly(event.target.checked)}
            className="size-4 accent-[var(--ns-accent)]"
          />
          <span>Public domain only</span>
        </label>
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

      {loading ? (
        <div className="flex flex-col gap-3">
          <p className="sr-only">Searching catalog...</p>
          <Skeleton className="h-[104px] w-full rounded-[14px]" />
          <Skeleton className="h-[104px] w-full rounded-[14px]" />
        </div>
      ) : null}

      {!loading && !error && items.length === 0 ? (
        <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
          No search results.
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
