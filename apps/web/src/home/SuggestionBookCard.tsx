import type { DiscoverySuggestion } from "@lector/contracts";
import { ArrowUpRight, Copy, ExternalLink } from "lucide-react";
import { memo } from "react";
import { resolveSuggestionCoverUrl } from "../catalog/cover-url.js";
import { Badge } from "../components/ui/badge.js";
import { type ContextMenuItemDef, useContextMenu } from "../components/ui/context-menu.js";
import { isSafeHttpsUrl } from "../lib/url.js";
import { BookPoster } from "../components/BookPoster.js";
import { copyTextToClipboard } from "../lib/clipboard.js";

export interface SourceContextMenuOptions {
  readonly idPrefix: string;
  readonly id: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly safeUrl?: string | undefined;
}

export function buildSourceContextMenuItems(
  options: SourceContextMenuOptions,
): ContextMenuItemDef[] {
  const { idPrefix, id, title, authors, safeUrl } = options;
  const titleAndAuthor = authors.length > 0 ? `${title} — ${authors.join(", ")}` : title;
  const items: ContextMenuItemDef[] = [];
  if (safeUrl) {
    items.push(
      {
        kind: "action",
        id: `${idPrefix}-open-${id}`,
        label: "Open source link",
        icon: <ExternalLink className="size-4" strokeWidth={1.75} />,
        onSelect: () => {
          if (typeof window !== "undefined") {
            window.open(safeUrl, "_blank", "noopener,noreferrer");
          }
        },
      },
      {
        kind: "action",
        id: `${idPrefix}-copy-url-${id}`,
        label: "Copy link",
        icon: <Copy className="size-4" strokeWidth={1.75} />,
        onSelect: () => {
          void copyTextToClipboard(safeUrl);
        },
      },
    );
  }
  items.push({
    kind: "action",
    id: `${idPrefix}-copy-${id}`,
    label: "Copy title & author",
    icon: <Copy className="size-4" strokeWidth={1.75} />,
    onSelect: () => {
      void copyTextToClipboard(titleAndAuthor);
    },
  });
  return items;
}

export interface SuggestionBookCardProps {
  readonly item: DiscoverySuggestion;
  readonly variant?: "compact" | "detailed";
  readonly idPrefix?: string;
}

export const SuggestionBookCard = memo(function SuggestionBookCard({
  item,
  variant = "compact",
  idPrefix = "suggestion",
}: SuggestionBookCardProps) {
  const { openContextMenu } = useContextMenu();
  const safeUrl = isSafeHttpsUrl(item.sourceUrl) ? item.sourceUrl : undefined;

  const handleContextMenu = (event: React.MouseEvent<HTMLElement>) => {
    const items = buildSourceContextMenuItems({
      idPrefix,
      id: item.id,
      title: item.title,
      authors: item.authors,
      safeUrl,
    });
    openContextMenu(event, { items, label: item.title });
  };

  if (variant === "detailed") {
    return (
      <article
        onContextMenu={handleContextMenu}
        className="flex h-full items-start gap-3 rounded-[14px] px-2.5 py-2.5 transition-colors duration-150 hover:bg-[var(--surface-hover)] sm:gap-5 sm:px-3.5 sm:py-3.5"
      >
        <div className="shrink-0 [&>.lector-book-poster]:h-[45px] [&>.lector-book-poster]:w-[32px] sm:[&>.lector-book-poster]:h-[56px] sm:[&>.lector-book-poster]:w-[40px]">
          <BookPoster title={item.title} coverUrl={resolveSuggestionCoverUrl(item)} size="md" />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <h4
            data-selectable="true"
            className="m-0 select-text text-[1.1875rem] font-medium leading-[1.25] tracking-[-0.005em] text-[var(--foreground)]"
            style={{ fontFamily: "var(--font-serif)" }}
          >
            {item.title}
          </h4>
          {item.authors.length > 0 && (
            <p
              data-selectable="true"
              className="m-0 select-text font-sans text-[0.875rem] text-[var(--muted-foreground)]"
            >
              {item.authors.join(", ")}
            </p>
          )}
          <p
            data-selectable="true"
            className="m-0 max-w-[65ch] select-text font-sans text-[0.875rem] leading-[1.55] text-[var(--foreground)]/85"
          >
            {item.summary}
          </p>
          <dl className="m-0 mt-1 flex flex-wrap items-center gap-2 font-sans text-[0.75rem]">
            <dt className="sr-only">Format</dt>
            <dd className="m-0">
              <Badge variant="neutral" className="bg-[var(--background)] uppercase">
                {item.format}
              </Badge>
            </dd>
            <dt className="sr-only">Language</dt>
            <dd className="m-0">
              <Badge variant="neutral" className="bg-[var(--background)]">
                {item.language}
              </Badge>
            </dd>
          </dl>
          {safeUrl && (
            <p className="m-0 mt-1 font-sans text-[0.8125rem]">
              <a
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[var(--ns-accent)] underline-offset-4 hover:underline pointer-coarse:py-2"
              >
                View original source
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </a>
            </p>
          )}
        </div>
      </article>
    );
  }

  return (
    <article
      onContextMenu={handleContextMenu}
      className="flex flex-wrap items-center justify-between gap-2.5 rounded-[12px] px-2 py-2 font-sans text-[0.86rem] transition-colors duration-150 hover:bg-[var(--surface-hover)] sm:flex-nowrap sm:gap-4 sm:px-2.5"
    >
      <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-3.5">
        <BookPoster title={item.title} coverUrl={resolveSuggestionCoverUrl(item)} size="sm" />
        <div className="min-w-0 flex-1">
          <span
            data-selectable="true"
            className="block select-text truncate text-[1rem] leading-snug text-[var(--foreground)]"
            style={{ fontFamily: "var(--font-serif)" }}
          >
            {item.title}
          </span>
          {item.authors.length > 0 && (
            <span
              data-selectable="true"
              className="mt-0.5 block select-text truncate text-[0.78rem] text-[var(--muted-foreground)]"
            >
              {item.authors.join(", ")}
            </span>
          )}
        </div>
      </div>
      {safeUrl && (
        <a
          href={safeUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center gap-1 text-[0.78rem] text-[var(--ns-accent)] no-underline hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
        >
          <span>View source</span>
          <ArrowUpRight className="size-3" strokeWidth={1.75} aria-hidden="true" />
        </a>
      )}
    </article>
  );
});
