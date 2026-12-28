import type { BookFormat, CatalogBookDto } from "@lector/contracts";
import { useState } from "react";
import { isSafeHttpsUrl } from "../discover/discover-api.js";

export interface CatalogBookCardProps {
  readonly book: CatalogBookDto;
  readonly importing?: boolean;
  readonly onAddToLibrary: (book: CatalogBookDto, preferredFormat?: BookFormat) => void;
}

export function CatalogBookCard({ book, importing = false, onAddToLibrary }: CatalogBookCardProps) {
  const defaultFormat = book.assets[0]?.format;
  const [selectedFormat, setSelectedFormat] = useState<BookFormat | undefined>(defaultFormat);

  const activeAsset =
    book.assets.find((asset) => asset.format === selectedFormat) ?? book.assets[0];
  const safeCoverUrl = isSafeHttpsUrl(book.coverUrl) ? book.coverUrl : undefined;
  const safeAttributionUrl = isSafeHttpsUrl(book.attributionUrl) ? book.attributionUrl : undefined;
  const alreadyInLibrary = book.alreadyInLibrary === true;
  const licenseLabel =
    activeAsset?.licenseLabel ??
    (book.licenseStatus === "public_domain" ? "Public Domain" : "Open Access");

  return (
    <article data-catalog-id={book.catalogId}>
      {safeCoverUrl ? <img src={safeCoverUrl} alt={`Cover for ${book.title}`} /> : null}

      <h3>{book.title}</h3>

      {book.authors.length > 0 ? <p>{book.authors.join(", ")}</p> : null}

      <p>
        <span>{book.languages.join(", ")}</span>
        {" · "}
        <span>{licenseLabel}</span>
      </p>

      {book.subjects.length > 0 ? (
        <ul>
          {book.subjects.map((subject) => (
            <li key={subject}>{subject}</li>
          ))}
        </ul>
      ) : null}

      {activeAsset?.requiresGeneration ? <p>Generated on demand — may take longer</p> : null}

      {safeAttributionUrl ? (
        <p>
          <a href={safeAttributionUrl} target="_blank" rel="noopener noreferrer">
            Source attribution
          </a>
        </p>
      ) : null}

      {book.assets.length > 1 ? (
        <label>
          Format{" "}
          <select
            value={selectedFormat ?? activeAsset?.format ?? ""}
            onChange={(event) => setSelectedFormat(event.target.value as BookFormat)}
            disabled={importing || alreadyInLibrary}
          >
            {book.assets.map((asset) => (
              <option key={asset.assetId} value={asset.format}>
                {asset.format.toUpperCase()}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <button
        type="button"
        disabled={importing || alreadyInLibrary || !activeAsset}
        onClick={() => onAddToLibrary(book, selectedFormat ?? activeAsset?.format)}
      >
        {alreadyInLibrary ? "In library" : importing ? "Adding..." : "Add to library"}
      </button>
    </article>
  );
}
