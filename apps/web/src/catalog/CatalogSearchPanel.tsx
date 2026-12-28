import type { BookFormat, CatalogBookDto, CatalogSourceStatus } from "@lector/contracts";
import { type FormEvent, useState } from "react";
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
    <section aria-label="Catalog search">
      <form onSubmit={handleSubmit}>
        <label>
          Search{" "}
          <input
            type="search"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Title, author, or topic"
            minLength={2}
            required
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
          <input
            type="checkbox"
            checked={publicDomainOnly}
            onChange={(event) => setPublicDomainOnly(event.target.checked)}
          />{" "}
          Public domain only
        </label>

        <button type="submit" disabled={loading}>
          Search
        </button>
      </form>

      {statusBanner ? <p role="status">{statusBanner}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      {loading ? <p>Searching catalog...</p> : null}
      {!loading && !error && items.length === 0 ? <p>No search results.</p> : null}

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
