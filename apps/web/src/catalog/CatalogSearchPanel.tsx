import type { BookFormat, CatalogBookDto, CatalogSourceStatus } from "@lector/contracts";
import { type FormEvent, useId, useState } from "react";
import { Button } from "../components/ui/button.js";
import { Checkbox } from "../components/ui/checkbox.js";
import { Input } from "../components/ui/input.js";
import { StaggerItem, StaggerList } from "../components/ui/motion-primitives.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.js";
import { Skeleton } from "../components/ui/skeleton.js";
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
    <section aria-label="Catalog search" className="flex flex-col gap-4 sm:gap-5">
      <h3
        className="m-0 text-[1.5rem] font-medium leading-[1.2] tracking-[-0.01em] text-[var(--foreground)]"
        style={{ fontFamily: "var(--font-serif)" }}
      >
        Search catalog
      </h3>

      <form onSubmit={handleSubmit} className="flex flex-col gap-2.5 sm:gap-3">
        <div className="grid grid-cols-2 items-end gap-2 sm:gap-3 lg:grid-cols-[1.6fr_0.8fr_0.8fr_auto]">
          <label
            htmlFor={searchId}
            className="col-span-2 flex flex-col gap-1.5 font-sans text-[0.8125rem] font-medium text-[var(--muted-foreground)] sm:col-span-1"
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
              placeholder="e.g. en, fr"
            />
          </label>

          <div className="flex flex-col gap-1.5 font-sans text-[0.8125rem] font-medium text-[var(--muted-foreground)]">
            <span>Format</span>
            <Select
              value={formats === "" ? "__all__" : formats}
              onValueChange={(value) => setFormats(value === "__all__" ? "" : value)}
            >
              <SelectTrigger aria-label="Format">
                <SelectValue placeholder="Any" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">Any</SelectItem>
                <SelectItem value="epub">EPUB</SelectItem>
                <SelectItem value="pdf">PDF</SelectItem>
                <SelectItem value="txt">TXT</SelectItem>
                <SelectItem value="html">HTML</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <Button type="submit" disabled={loading} className="col-span-2 w-full sm:col-span-1 lg:w-auto">
            Search
          </Button>
        </div>

        <div className="inline-flex w-fit items-center gap-2 font-sans text-[0.8125rem] text-[var(--muted-foreground)] select-none">
          <Checkbox
            id="catalog-public-domain-only"
            checked={publicDomainOnly}
            onCheckedChange={(checked) => setPublicDomainOnly(checked === true)}
          />
          <label htmlFor="catalog-public-domain-only" className="cursor-pointer">
            Public domain only
          </label>
        </div>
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
          <p className="sr-only">Searching books…</p>
          <Skeleton className="h-[104px] w-full rounded-[14px]" />
          <Skeleton className="h-[104px] w-full rounded-[14px]" />
        </div>
      ) : null}

      {!loading && !error && items.length === 0 ? (
        <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
          No books matched your search. Try a different title, author, or filter.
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
