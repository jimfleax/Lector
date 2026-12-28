import type {
  BookFormat,
  CatalogBookDto,
  CatalogSourceStatus,
  CatalogSuggestionsSort,
} from "@lector/contracts";
import { type FormEvent, useState } from "react";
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
    <section aria-label="Catalog suggestions">
      <form onSubmit={handleSubmit}>
        <label>
          Topic{" "}
          <input
            type="text"
            value={topics}
            onChange={(event) => setTopics(event.target.value)}
            placeholder="fiction, science"
          />
        </label>

        <label>
          Language{" "}
          <input
            type="text"
            value={languages}
            onChange={(event) => setLanguages(event.target.value)}
            placeholder="en"
          />
        </label>

        <label>
          Format{" "}
          <select value={formats} onChange={(event) => setFormats(event.target.value)}>
            <option value="">Any</option>
            <option value="epub">EPUB</option>
            <option value="pdf">PDF</option>
            <option value="txt">TXT</option>
            <option value="html">HTML</option>
          </select>
        </label>

        <label>
          Sort{" "}
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value as CatalogSuggestionsSort)}
          >
            <option value="relevance">Relevance</option>
            <option value="popular">Popular</option>
            <option value="newest">Newest</option>
            <option value="random">Random</option>
          </select>
        </label>

        <button type="submit" disabled={loading}>
          Apply filters
        </button>
      </form>

      {statusBanner ? <p role="status">{statusBanner}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      {loading ? <p>Loading suggestions...</p> : null}
      {!loading && !error && items.length === 0 ? <p>No catalog suggestions found.</p> : null}

      {items.length > 0 ? (
        <div>
          {items.map((book) => (
            <CatalogBookCard
              key={book.catalogId}
              book={book}
              importing={importingId === book.catalogId}
              onAddToLibrary={onAddToLibrary}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}
