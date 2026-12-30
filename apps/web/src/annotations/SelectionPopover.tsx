import type { HighlightColor } from "@lector/contracts";
import type { SelectionViewportRect } from "@lector/reader-core";
import {
  BookOpenText,
  BookmarkPlus,
  Copy,
  FileText,
  Languages,
  MessageSquarePlus,
  MoreHorizontal,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "../components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.js";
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

export interface FloatingStripPosition {
  readonly top: number;
  readonly left: number;
  readonly placement: "above" | "below";
}

/**
 * Computes a viewport-clamped floating position anchored above a selection rect
 * (flipping below when close to the top edge).
 */
export function computeFloatingStripPosition(
  rect: SelectionViewportRect,
  viewportWidth: number,
  viewportHeight: number,
  stripWidth = 440,
  stripHeight = 46,
  margin = 12,
  gap = 10,
): FloatingStripPosition {
  const effectiveWidth = Math.min(stripWidth, Math.max(200, viewportWidth - margin * 2));
  const centerX = rect.left + rect.width / 2;
  const rawLeft = centerX - effectiveWidth / 2;
  const maxLeft = Math.max(margin, viewportWidth - effectiveWidth - margin);
  const left = Math.max(margin, Math.min(rawLeft, maxLeft));

  const aboveTop = rect.top - stripHeight - gap;
  const belowTop = rect.top + rect.height + gap;
  const fitsAbove = aboveTop >= margin;
  const maxTop = Math.max(margin, viewportHeight - stripHeight - margin);
  if (fitsAbove) {
    return { top: Math.min(aboveTop, maxTop), left, placement: "above" };
  }
  return { top: Math.max(margin, Math.min(belowTop, maxTop)), left, placement: "below" };
}

export interface SelectionPopoverProps {
  readonly selectedText?: string | undefined;
  readonly activeColor?: SelectableHighlightColor | undefined;
  readonly disabled?: boolean | undefined;
  readonly aiBusy?: boolean | undefined;
  readonly showAnnotations?: boolean | undefined;
  readonly showVocabulary?: boolean | undefined;
  readonly onHighlight: (color: SelectableHighlightColor) => void;
  readonly onDelete?: (() => void) | undefined;
  readonly onAddNote: () => void;
  readonly onSaveWord: () => void;
  readonly onDefine?: (() => void) | undefined;
  readonly onExplain?: (() => void) | undefined;
  readonly onTranslate?: (() => void) | undefined;
  readonly onSummarize?: (() => void) | undefined;
  readonly onCopy?: (() => void) | undefined;
  readonly onDismiss?: (() => void) | undefined;
}

export function SelectionPopover(props: SelectionPopoverProps) {
  const {
    activeColor,
    disabled = false,
    aiBusy = false,
    showAnnotations = true,
    showVocabulary = true,
    onHighlight,
    onDelete,
    onAddNote,
    onSaveWord,
    onDefine,
    onExplain,
    onTranslate,
    onSummarize,
    onCopy,
    onDismiss,
  } = props;

  const hasLookupActions = onDefine !== undefined || onExplain !== undefined;
  const hasOverflowActions =
    onTranslate !== undefined || onSummarize !== undefined || onCopy !== undefined;

  return (
    <div
      role="toolbar"
      aria-label="Selection actions"
      className="lector-popover-surface inline-flex max-w-[calc(100vw-1rem)] flex-wrap items-center gap-0.5 rounded-[18px] border border-[var(--border)] bg-[var(--popover)] px-1.5 py-1 font-sans text-[var(--popover-foreground)] shadow-lg backdrop-blur-md sm:rounded-full sm:px-2"
    >
      {showAnnotations && (
        <>
          <div className="flex items-center gap-0.5 px-0.5">
            {SELECTABLE_HIGHLIGHT_COLORS.map((color) => {
              const swatch = HIGHLIGHT_COLOR_STYLES[color];
              const isActive = activeColor === color;
              return (
                <button
                  key={color}
                  type="button"
                  disabled={disabled}
                  aria-label={`Highlight ${color}`}
                  aria-pressed={activeColor !== undefined ? isActive : undefined}
                  data-color={color}
                  data-active={isActive ? "true" : undefined}
                  onClick={() => onHighlight(color)}
                  className={`inline-flex size-7 cursor-pointer items-center justify-center rounded-full border-0 transition-[background-color,transform,box-shadow] duration-150 pointer-coarse:min-h-9 pointer-coarse:min-w-9 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)] disabled:pointer-events-none disabled:opacity-45 ${
                    isActive
                      ? "scale-105 bg-[var(--surface-hover)] ring-2 ring-[var(--ns-accent)]"
                      : `bg-transparent hover:scale-105 hover:bg-[var(--surface-hover)] hover:ring-2 ${swatch.ring}`
                  }`}
                >
                  <span aria-hidden="true" className={`size-3.5 rounded-full ${swatch.dot}`} />
                  <span className="sr-only">{color}</span>
                </button>
              );
            })}
          </div>

          {onDelete !== undefined && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={disabled}
              aria-label="Remove highlight"
              onClick={onDelete}
              className="size-7 rounded-full text-[var(--muted-foreground)] hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive)] pointer-coarse:min-h-9 pointer-coarse:min-w-9"
            >
              <Trash2 aria-hidden="true" className="size-3.5" />
            </Button>
          )}

          <Separator orientation="vertical" className="mx-0.5 h-5" />

          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={onAddNote}
            className="h-7 rounded-full px-2.5 text-[0.75rem] pointer-coarse:min-h-9"
          >
            <MessageSquarePlus aria-hidden="true" className="size-3.5" />
            Add Note
          </Button>
        </>
      )}

      {showVocabulary && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={onSaveWord}
          className="h-7 rounded-full px-2.5 text-[0.75rem] pointer-coarse:min-h-9"
        >
          <BookmarkPlus aria-hidden="true" className="size-3.5" />
          Save Word
        </Button>
      )}

      {hasLookupActions && (
        <>
          <Separator orientation="vertical" className="mx-0.5 h-5" />
          {onDefine !== undefined && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={aiBusy}
              onClick={onDefine}
              className="h-7 rounded-full px-2.5 text-[0.75rem] pointer-coarse:min-h-9"
            >
              <BookOpenText aria-hidden="true" className="size-3.5" />
              Define
            </Button>
          )}
          {onExplain !== undefined && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={aiBusy}
              onClick={onExplain}
              className="h-7 rounded-full px-2.5 text-[0.75rem] pointer-coarse:min-h-9"
            >
              <Sparkles aria-hidden="true" className="size-3.5" />
              Explain
            </Button>
          )}
        </>
      )}

      {hasOverflowActions && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="More selection actions"
              className="size-7 rounded-full text-[var(--muted-foreground)] hover:text-[var(--foreground)] pointer-coarse:min-h-9 pointer-coarse:min-w-9"
            >
              <MoreHorizontal aria-hidden="true" className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            sideOffset={6}
            className="min-w-40 border border-[var(--border)] bg-[var(--popover)] text-[var(--popover-foreground)]"
          >
            {onTranslate !== undefined && (
              <DropdownMenuItem disabled={aiBusy} onSelect={onTranslate} className="gap-2">
                <Languages aria-hidden="true" className="size-3.5" />
                <span>Translate</span>
              </DropdownMenuItem>
            )}
            {onSummarize !== undefined && (
              <DropdownMenuItem disabled={aiBusy} onSelect={onSummarize} className="gap-2">
                <FileText aria-hidden="true" className="size-3.5" />
                <span>Summarize</span>
              </DropdownMenuItem>
            )}
            {onCopy !== undefined && (
              <DropdownMenuItem onSelect={onCopy} className="gap-2">
                <Copy aria-hidden="true" className="size-3.5" />
                <span>Copy</span>
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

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
            className="size-7 rounded-full text-[var(--muted-foreground)] hover:text-[var(--foreground)] pointer-coarse:min-h-9 pointer-coarse:min-w-9"
          >
            <X aria-hidden="true" className="size-3.5" />
            <span className="sr-only">Close</span>
          </Button>
        </>
      )}
    </div>
  );
}
