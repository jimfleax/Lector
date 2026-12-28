import type { HighlightColor } from "@lector/contracts";
import { BookmarkPlus, MessageSquarePlus, X } from "lucide-react";
import { Button } from "../components/ui/button.js";
import { Separator } from "../components/ui/separator.js";

export type SelectableHighlightColor = Exclude<HighlightColor, "none">;

export const SELECTABLE_HIGHLIGHT_COLORS: readonly SelectableHighlightColor[] = [
  "yellow",
  "green",
  "blue",
  "pink",
  "purple",
];

export const HIGHLIGHT_COLOR_STYLES: Record<
  SelectableHighlightColor,
  { readonly dot: string; readonly quoteBorder: string; readonly ring: string }
> = {
  yellow: {
    dot: "bg-amber-400 dark:bg-amber-300",
    quoteBorder: "border-l-amber-400/75 dark:border-l-amber-300/65",
    ring: "hover:ring-amber-400/40 dark:hover:ring-amber-300/40",
  },
  green: {
    dot: "bg-emerald-500 dark:bg-emerald-400",
    quoteBorder: "border-l-emerald-500/70 dark:border-l-emerald-400/65",
    ring: "hover:ring-emerald-500/35 dark:hover:ring-emerald-400/35",
  },
  blue: {
    dot: "bg-sky-500 dark:bg-sky-400",
    quoteBorder: "border-l-sky-500/70 dark:border-l-sky-400/65",
    ring: "hover:ring-sky-500/35 dark:hover:ring-sky-400/35",
  },
  pink: {
    dot: "bg-rose-400 dark:bg-rose-300",
    quoteBorder: "border-l-rose-400/75 dark:border-l-rose-300/65",
    ring: "hover:ring-rose-400/40 dark:hover:ring-rose-300/40",
  },
  purple: {
    dot: "bg-violet-500 dark:bg-violet-400",
    quoteBorder: "border-l-violet-500/70 dark:border-l-violet-400/65",
    ring: "hover:ring-violet-500/35 dark:hover:ring-violet-400/35",
  },
};

export interface SelectionPopoverProps {
  readonly selectedText?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly onHighlight: (color: SelectableHighlightColor) => void;
  readonly onAddNote: () => void;
  readonly onSaveWord: () => void;
  readonly onDismiss?: (() => void) | undefined;
}

export function SelectionPopover(props: SelectionPopoverProps) {
  const { disabled = false, onHighlight, onAddNote, onSaveWord, onDismiss } = props;

  return (
    <div
      role="toolbar"
      aria-label="Selection actions"
      className="lector-popover-surface inline-flex flex-wrap items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--popover)] px-2 py-1.5 font-sans text-[var(--popover-foreground)]"
    >
      <div className="flex items-center gap-1 px-0.5">
        {SELECTABLE_HIGHLIGHT_COLORS.map((color) => {
          const swatch = HIGHLIGHT_COLOR_STYLES[color];
          return (
            <button
              key={color}
              type="button"
              disabled={disabled}
              aria-label={`Highlight ${color}`}
              data-color={color}
              onClick={() => onHighlight(color)}
              className={`inline-flex size-7 items-center justify-center rounded-full border-0 bg-transparent transition-[background-color,transform,box-shadow] duration-150 hover:scale-105 hover:bg-[var(--surface-hover)] hover:ring-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)] disabled:pointer-events-none disabled:opacity-45 ${swatch.ring}`}
            >
              <span aria-hidden="true" className={`size-3.5 rounded-full ${swatch.dot}`} />
              <span className="sr-only">{color}</span>
            </button>
          );
        })}
      </div>

      <Separator orientation="vertical" className="mx-0.5 h-5" />

      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={disabled}
        onClick={onAddNote}
        className="h-7 rounded-full px-2.5 text-[0.75rem]"
      >
        <MessageSquarePlus aria-hidden="true" className="size-3.5" />
        Add Note
      </Button>

      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={disabled}
        onClick={onSaveWord}
        className="h-7 rounded-full px-2.5 text-[0.75rem]"
      >
        <BookmarkPlus aria-hidden="true" className="size-3.5" />
        Save Word
      </Button>

      {onDismiss !== undefined && (
        <>
          <Separator orientation="vertical" className="mx-0.5 h-5" />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={disabled}
            aria-label="Dismiss selection"
            onClick={onDismiss}
            className="size-7 rounded-full text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            <X aria-hidden="true" className="size-3.5" />
            <span className="sr-only">Close</span>
          </Button>
        </>
      )}
    </div>
  );
}
