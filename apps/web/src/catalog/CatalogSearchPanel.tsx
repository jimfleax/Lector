import type { BookFormat, CatalogBookDto, CatalogSourceStatus } from "@lector/contracts";
import { type FormEvent, useId, useState } from "react";
import { Button } from "../components/ui/button.js";
import { Checkbox } from "../components/ui/checkbox.js";
import { Input } from "../components/ui/input.js";
import { CatalogFormatSelect } from "./CatalogFormatSelect.js";
import { CatalogResultsSection } from "./CatalogResultsSection.js";
import type { CatalogSearchParams } from "./catalog-api.js";

export interface CatalogSearchPanelProps {
  readonly items: readonly CatalogBookDto[];
  readonly sourcesStatus: readonly CatalogSourceStatus[];
  readonly loading: boolean;
  readonly hasSearched?: boolean;
  readonly importingId?: string | null;
  readonly error: string | null;
  readonly onSearch: (query: CatalogSearchParams) => void;
  readonly onAddToLibrary: (book: CatalogBookDto, preferredFormat?: BookFormat) => void;
}

export function CatalogSearchPanel({
  items,
  sourcesStatus,
  loading,
  hasSearched: hasSearchedProp,
  importingId = null,
  error,
  onSearch,
  onAddToLibrary,
}: CatalogSearchPanelProps) {
  const [q, setQ] = useState("");
  const [languages, setLanguages] = useState("");
  const [formats, setFormats] = useState("");
  const [publicDomainOnly, setPublicDomainOnly] = useState(false);
  const [localHasSearched, setLocalHasSearched] = useState(false);
  const searchId = useId();
  const languageId = useId();
  const publicDomainId = useId();

  const hasSearched = hasSearchedProp ?? (localHasSearched || items.length > 0);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedQ = q.trim();
    if (trimmedQ.length < 2) {
      return;
    }
    setLocalHasSearched(true);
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

          <CatalogFormatSelect value={formats} onChange={setFormats} />

          <Button
            type="submit"
            disabled={loading}
            className="col-span-2 w-full sm:col-span-1 lg:w-auto"
          >
            Search
          </Button>
        </div>

        <div className="inline-flex w-fit items-center gap-2 font-sans text-[0.8125rem] text-[var(--muted-foreground)] select-none">
          <Checkbox
            id={publicDomainId}
            checked={publicDomainOnly}
            onCheckedChange={(checked) => setPublicDomainOnly(checked === true)}
          />
          <label htmlFor={publicDomainId} className="cursor-pointer">
            Public domain only
          </label>
        </div>
      </form>

      <CatalogResultsSection
        items={items}
        sourcesStatus={sourcesStatus}
        loading={loading}
        loadingLabel="Searching books…"
        importingId={importingId}
        error={error}
        emptyMessage={
          hasSearched
            ? "No books matched your search. Try a different title, author, or filter."
            : "Search by title, author, or topic to browse open-access books."
        }
        onAddToLibrary={onAddToLibrary}
      />
    </section>
  );
}
