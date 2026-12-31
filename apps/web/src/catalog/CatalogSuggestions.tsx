import type {
  BookFormat,
  CatalogBookDto,
  CatalogSourceStatus,
  CatalogSuggestionsSort,
} from "@lector/contracts";
import { type FormEvent, useId, useState } from "react";
import { Button } from "../components/ui/button.js";
import { Input } from "../components/ui/input.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.js";
import { CatalogFormatSelect } from "./CatalogFormatSelect.js";
import { CatalogResultsSection } from "./CatalogResultsSection.js";
import type { CatalogSuggestionsParams } from "./catalog-api.js";

export interface CatalogSuggestionsProps {
  readonly items: readonly CatalogBookDto[];
  readonly sourcesStatus: readonly CatalogSourceStatus[];
  readonly loading: boolean;
  readonly importingId?: string | null;
  readonly error: string | null;
  readonly onLoadSuggestions: (filter: CatalogSuggestionsParams) => void;
  readonly onAddToLibrary: (book: CatalogBookDto, preferredFormat?: BookFormat) => void;
}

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
    <section aria-label="Catalog suggestions" className="flex flex-col gap-4 sm:gap-5">
      <h3
        className="m-0 text-[1.5rem] font-medium leading-[1.2] tracking-[-0.01em] text-[var(--foreground)]"
        style={{ fontFamily: "var(--font-serif)" }}
      >
        Catalog suggestions
      </h3>

      <form
        onSubmit={handleSubmit}
        className="grid grid-cols-2 items-end gap-2 sm:gap-3 lg:grid-cols-[1.4fr_0.8fr_0.8fr_0.9fr_auto]"
      >
        <label
          htmlFor={topicId}
          className="col-span-2 flex flex-col gap-1.5 font-sans text-[0.8125rem] font-medium text-[var(--muted-foreground)] sm:col-span-1"
        >
          <span>Topic</span>
          <Input
            id={topicId}
            type="text"
            value={topics}
            onChange={(event) => setTopics(event.target.value)}
            placeholder="e.g. fiction, science"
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

        <div className="flex flex-col gap-1.5 font-sans text-[0.8125rem] font-medium text-[var(--muted-foreground)]">
          <span>Sort</span>
          <Select value={sort} onValueChange={(value) => setSort(value as CatalogSuggestionsSort)}>
            <SelectTrigger aria-label="Sort">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="relevance">Relevance</SelectItem>
              <SelectItem value="popular">Popular</SelectItem>
              <SelectItem value="newest">Newest</SelectItem>
              <SelectItem value="random">Random</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <Button
          type="submit"
          disabled={loading}
          className="w-full sm:col-span-2 lg:col-span-1 lg:w-auto"
        >
          Apply filters
        </Button>
      </form>

      <CatalogResultsSection
        items={items}
        sourcesStatus={sourcesStatus}
        loading={loading}
        loadingLabel="Loading book suggestions…"
        importingId={importingId}
        error={error}
        emptyMessage="No book suggestions match these filters yet. Try clearing a filter."
        onAddToLibrary={onAddToLibrary}
      />
    </section>
  );
}
