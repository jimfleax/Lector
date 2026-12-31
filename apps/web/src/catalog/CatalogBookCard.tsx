import type { BookFormat, CatalogBookDto } from "@lector/contracts";
import { ArrowUpRight, Copy, ExternalLink, Plus } from "lucide-react";
import { useState } from "react";
import { Badge } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import { type ContextMenuItemDef, useContextMenu } from "../components/ui/context-menu.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.js";
import { isSafeHttpsUrl } from "../lib/url.js";
import { BookPoster } from "../components/BookPoster.js";
import { cn } from "../lib/utils.js";
import { resolveCatalogCoverUrl } from "./cover-url.js";
import { copyTextToClipboard } from "../lib/clipboard.js";

export interface CatalogBookCardProps {
  readonly book: CatalogBookDto;
  readonly importing?: boolean;
  readonly onAddToLibrary: (book: CatalogBookDto, preferredFormat?: BookFormat) => void;
}

export function CatalogBookCard({ book, importing = false, onAddToLibrary }: CatalogBookCardProps) {
  const { openContextMenu } = useContextMenu();
  const defaultFormat = book.assets[0]?.format;
  const [selectedFormat, setSelectedFormat] = useState<BookFormat | undefined>(defaultFormat);

  const activeAsset =
    book.assets.find((asset) => asset.format === selectedFormat) ?? book.assets[0];
  const safeAttributionUrl = isSafeHttpsUrl(book.attributionUrl) ? book.attributionUrl : undefined;
  const alreadyInLibrary = book.alreadyInLibrary === true;
  const licenseLabel =
    activeAsset?.licenseLabel ??
    (book.licenseStatus === "public_domain" ? "Public Domain" : "Open Access");
  const titleAndAuthor =
    book.authors.length > 0 ? `${book.title} — ${book.authors.join(", ")}` : book.title;

  const handleContextMenu = (event: React.MouseEvent<HTMLElement>) => {
    const items: ContextMenuItemDef[] = [];
    if (!alreadyInLibrary) {
      items.push({
        kind: "action",
        id: `catalog-add-${book.catalogId}`,
        label: "Add to library",
        icon: <Plus className="size-4" strokeWidth={1.75} />,
        disabled: importing || !activeAsset,
        onSelect: () => onAddToLibrary(book, selectedFormat ?? activeAsset?.format),
      });
    }
    if (safeAttributionUrl) {
      items.push(
        {
          kind: "action",
          id: `catalog-open-url-${book.catalogId}`,
          label: "Open book source",
          icon: <ExternalLink className="size-4" strokeWidth={1.75} />,
          onSelect: () => {
            if (typeof window !== "undefined") {
              window.open(safeAttributionUrl, "_blank", "noopener,noreferrer");
            }
          },
        },
        {
          kind: "action",
          id: `catalog-copy-url-${book.catalogId}`,
          label: "Copy source link",
          icon: <Copy className="size-4" strokeWidth={1.75} />,
          onSelect: () => {
            void copyTextToClipboard(safeAttributionUrl);
          },
        },
      );
    }
    items.push({
      kind: "action",
      id: `catalog-copy-${book.catalogId}`,
      label: "Copy title & author",
      icon: <Copy className="size-4" strokeWidth={1.75} />,
      onSelect: () => {
        void copyTextToClipboard(titleAndAuthor);
      },
    });
    openContextMenu(event, { items, label: book.title });
  };

  return (
    <article
      data-catalog-id={book.catalogId}
      onContextMenu={handleContextMenu}
      className={cn(
        "group flex h-full flex-col gap-3 rounded-[14px] bg-[var(--surface-soft)] px-3 py-3",
        "transition-colors duration-150 hover:bg-[var(--surface-hover)]",
        "sm:flex-row sm:items-start sm:justify-between sm:gap-5 sm:px-4 sm:py-4",
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3 sm:gap-4">
        <div className="shrink-0 [&>.lector-book-poster]:h-[45px] [&>.lector-book-poster]:w-[32px] sm:[&>.lector-book-poster]:h-[56px] sm:[&>.lector-book-poster]:w-[40px]">
          <BookPoster title={book.title} coverUrl={resolveCatalogCoverUrl(book)} size="md" />
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <h3
            data-selectable="true"
            className="m-0 select-text text-[1.1875rem] font-medium leading-[1.25] tracking-[-0.005em] text-[var(--foreground)]"
            style={{ fontFamily: "var(--font-serif)" }}
          >
            {book.title}
          </h3>

          {book.authors.length > 0 ? (
            <p
              data-selectable="true"
              className="m-0 select-text font-sans text-[0.875rem] text-[var(--muted-foreground)]"
            >
              {book.authors.join(", ")}
            </p>
          ) : null}

          <div className="mt-0.5 flex flex-wrap items-center gap-2 font-sans text-[0.75rem] text-[var(--muted-foreground)]">
            {book.languages.length > 0 ? (
              <span className="tabular-nums">{book.languages.join(", ")}</span>
            ) : null}
            {book.languages.length > 0 ? <span aria-hidden="true">·</span> : null}
            <Badge variant={book.licenseStatus === "public_domain" ? "accent" : "neutral"}>
              {licenseLabel}
            </Badge>
          </div>

          {book.subjects.length > 0 ? (
            <ul
              data-selectable="true"
              className="m-0 mt-1 flex select-text list-none flex-wrap gap-1.5 p-0"
            >
              {book.subjects.map((subject) => (
                <li key={subject}>
                  <Badge
                    variant="neutral"
                    data-selectable="true"
                    className="select-text bg-[var(--background)] font-normal"
                  >
                    {subject}
                  </Badge>
                </li>
              ))}
            </ul>
          ) : null}

          {activeAsset?.requiresGeneration ? (
            <p className="m-0 mt-1 font-sans text-[0.75rem] text-[var(--warning)]">
              Prepared when you add it — may take a moment
            </p>
          ) : null}

          {safeAttributionUrl ? (
            <p className="m-0 mt-1 font-sans text-[0.8125rem]">
              <a
                href={safeAttributionUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[var(--ns-accent)] underline-offset-4 hover:underline pointer-coarse:py-2"
              >
                View source
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </a>
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex w-full shrink-0 flex-wrap items-center justify-between gap-2 sm:w-auto sm:flex-col sm:items-end sm:gap-2.5">
        {book.assets.length > 1 ? (
          <div className="flex items-center gap-1.5 font-sans text-[0.75rem] text-[var(--muted-foreground)] sm:gap-2">
            <span>Format</span>
            <Select
              value={selectedFormat ?? activeAsset?.format ?? ""}
              onValueChange={(value) => setSelectedFormat(value as BookFormat)}
              disabled={importing || alreadyInLibrary}
            >
              <SelectTrigger
                aria-label="Format"
                className="touch-hit h-8 w-auto min-w-[4.75rem] rounded-[10px] border border-[var(--border)] bg-[var(--background)] px-2 text-[0.8125rem] tabular-nums sm:min-w-[5.5rem] sm:px-2.5"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {book.assets.map((asset) => (
                  <SelectItem key={asset.assetId} value={asset.format}>
                    {asset.format.toUpperCase()}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}

        <Button
          type="button"
          size="sm"
          variant={alreadyInLibrary ? "secondary" : "default"}
          disabled={importing || alreadyInLibrary || !activeAsset}
          aria-label={
            alreadyInLibrary
              ? `${book.title} is in your library`
              : importing
                ? `Adding ${book.title} to library`
                : `Add ${book.title} to library`
          }
          onClick={() => onAddToLibrary(book, selectedFormat ?? activeAsset?.format)}
        >
          {alreadyInLibrary ? "In library" : importing ? "Adding..." : "Add to library"}
        </Button>
      </div>
    </article>
  );
}
