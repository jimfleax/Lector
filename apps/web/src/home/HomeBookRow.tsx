import type { BookRecord } from "@lector/contracts";
import { BookOpen, Copy, Library } from "lucide-react";
import { memo } from "react";
import { type ContextMenuItemDef, useContextMenu } from "../components/ui/context-menu.js";
import { BookPoster } from "../components/BookPoster.js";
import { DottedProgressBar } from "../components/DottedProgressBar.js";
import type { ShelfLengthScale } from "./home-helpers.js";
import { copyTextToClipboard } from "../lib/clipboard.js";

export interface HomeBookRowProps {
  readonly book: BookRecord;
  readonly coverUrl: string | null;
  readonly progress: number | null;
  readonly shelfScale: ShelfLengthScale | null;
  readonly onOpenBook: (book: BookRecord) => void;
  readonly onGoToLibrary: () => void;
}

export const HomeBookRow = memo(function HomeBookRow({
  book,
  coverUrl,
  progress,
  shelfScale,
  onOpenBook,
  onGoToLibrary,
}: HomeBookRowProps) {
  const { openContextMenu } = useContextMenu();
  const titleAndAuthor =
    book.authors.length > 0 ? `${book.title} — ${book.authors.join(", ")}` : book.title;
  const menuItems: ContextMenuItemDef[] = [
    {
      kind: "action",
      id: `home-open-${book.publicId}`,
      label: "Open",
      icon: <BookOpen className="size-4" strokeWidth={1.75} />,
      onSelect: () => onOpenBook(book),
    },
    {
      kind: "action",
      id: `home-copy-${book.publicId}`,
      label: "Copy title & author",
      icon: <Copy className="size-4" strokeWidth={1.75} />,
      onSelect: () => {
        void copyTextToClipboard(titleAndAuthor);
      },
    },
    {
      kind: "action",
      id: `home-library-${book.publicId}`,
      label: "Go to Library",
      icon: <Library className="size-4" strokeWidth={1.75} />,
      onSelect: onGoToLibrary,
    },
  ];

  return (
    <li onContextMenu={(event) => openContextMenu(event, { items: menuItems, label: book.title })}>
      <button
        type="button"
        onClick={() => onOpenBook(book)}
        className="flex w-full cursor-pointer appearance-none flex-col gap-2.5 rounded-[12px] border-0 bg-transparent px-2.5 py-2.5 text-left transition-colors duration-150 hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:rounded-[14px] sm:px-3.5 sm:py-3.5"
      >
        <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-4">
          <BookPoster title={book.title} coverUrl={coverUrl} />
          <div className="min-w-0 flex-1">
            <span
              className="block truncate text-[1rem] leading-snug text-[var(--foreground)] sm:text-[1.1rem]"
              style={{ fontFamily: "var(--font-serif)" }}
            >
              {book.title}
            </span>
            {book.authors.length > 0 && (
              <span className="mt-0.5 block truncate font-sans text-[0.8rem] text-[var(--muted-foreground)]">
                {book.authors.join(", ")}
              </span>
            )}
          </div>
        </div>

        <div className="min-w-0 self-end sm:self-auto">
          <DottedProgressBar
            title={book.title}
            progress={progress}
            fileSizeBytes={book.fileSizeBytes}
            format={book.format}
            shelfScale={shelfScale}
          />
        </div>
      </button>
    </li>
  );
});
