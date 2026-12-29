import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  List,
  Maximize2,
  MessageSquareText,
  Minimize2,
  Sparkles,
} from "lucide-react";
import type * as React from "react";
import { Button } from "@/components/ui/button.js";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip.js";
import { cn } from "@/lib/utils.js";
import { BookPoster } from "../home/BookPoster.js";

export interface ReaderTopBarProps {
  readonly title: string;
  readonly coverUrl?: string | null | undefined;
  readonly onBack: () => void;
  readonly showToc?: boolean | undefined;
  readonly tocOpen?: boolean | undefined;
  readonly onToggleToc?: (() => void) | undefined;
  readonly displayPopover?: React.ReactNode;
  readonly fontPopover?: React.ReactNode;
  readonly lookupOpen?: boolean | undefined;
  readonly onToggleLookup?: (() => void) | undefined;
  readonly annotationsOpen?: boolean | undefined;
  readonly onToggleAnnotations?: (() => void) | undefined;
  readonly bookmarked?: boolean | undefined;
  readonly onBookmark?: (() => void) | undefined;
  readonly readerMode?: boolean | undefined;
  readonly onToggleReaderMode?: (() => void) | undefined;
  readonly isFullscreen?: boolean | undefined;
  readonly fullscreenSupported?: boolean | undefined;
  readonly onToggleFullscreen?: (() => void) | undefined;
  readonly moreMenu?: React.ReactNode;
  readonly className?: string | undefined;
}

const READER_ICON_BUTTON_CLASS =
  "size-8 rounded-[10px] text-[var(--reader-muted)] transition-colors hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] focus-visible:outline-[var(--reader-accent)] aria-pressed:bg-[var(--reader-accent-soft)] aria-pressed:text-[var(--reader-accent)]";

export function ReaderTopBar({
  title,
  coverUrl = null,
  onBack,
  showToc = false,
  tocOpen = false,
  onToggleToc,
  displayPopover,
  fontPopover,
  lookupOpen = false,
  onToggleLookup,
  annotationsOpen = false,
  onToggleAnnotations,
  bookmarked = false,
  onBookmark,
  readerMode = false,
  onToggleReaderMode,
  isFullscreen = false,
  fullscreenSupported = false,
  onToggleFullscreen,
  moreMenu,
  className,
}: ReaderTopBarProps) {
  return (
    <TooltipProvider delayDuration={300}>
      <header
        data-slot="reader-top-bar"
        className={cn(
          "flex h-12 w-full items-center justify-between gap-3 border-b border-[var(--reader-border)] bg-[var(--reader-canvas)]/88 px-3 font-sans text-[var(--reader-ink)] backdrop-blur-md sm:px-4",
          className,
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onBack}
            aria-label="Back to library"
            className="h-8 shrink-0 gap-1.5 rounded-[10px] px-2 text-[0.8125rem] font-medium text-[var(--reader-muted)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] focus-visible:outline-[var(--reader-accent)]"
          >
            <ArrowLeft className="size-4" strokeWidth={1.75} />
            <span className="hidden sm:inline">Back to library</span>
          </Button>

          {coverUrl ? <BookPoster title={title} coverUrl={coverUrl} size="xs" /> : null}

          <h1
            title={title}
            className="m-0 min-w-0 truncate font-display text-[1.0625rem] font-medium leading-none tracking-[-0.01em] text-[var(--reader-ink)] sm:text-[1.125rem]"
          >
            {title}
          </h1>
        </div>

        <nav aria-label="Reader controls" className="flex shrink-0 items-center gap-0.5 sm:gap-1">
          {showToc && onToggleToc ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Table of contents"
                  aria-pressed={tocOpen}
                  onClick={onToggleToc}
                  className={READER_ICON_BUTTON_CLASS}
                >
                  <List className="size-4" strokeWidth={1.75} />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">Table of contents (T)</TooltipContent>
            </Tooltip>
          ) : null}

          {displayPopover}
          {fontPopover}

          {onToggleLookup ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Lookup"
                  aria-pressed={lookupOpen}
                  data-sidebar-toggle="true"
                  onClick={onToggleLookup}
                  className={READER_ICON_BUTTON_CLASS}
                >
                  <Sparkles className="size-4" strokeWidth={1.75} />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">Lookup</TooltipContent>
            </Tooltip>
          ) : null}

          {onToggleAnnotations ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Annotations"
                  aria-pressed={annotationsOpen}
                  data-sidebar-toggle="true"
                  onClick={onToggleAnnotations}
                  className={READER_ICON_BUTTON_CLASS}
                >
                  <MessageSquareText className="size-4" strokeWidth={1.75} />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">Annotations (A)</TooltipContent>
            </Tooltip>
          ) : null}

          {onBookmark ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Bookmark"
                  aria-pressed={bookmarked}
                  onClick={onBookmark}
                  className={READER_ICON_BUTTON_CLASS}
                >
                  <Bookmark
                    className="size-4"
                    strokeWidth={1.75}
                    fill={bookmarked ? "currentColor" : "none"}
                  />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">Bookmark (B)</TooltipContent>
            </Tooltip>
          ) : null}

          {onToggleReaderMode ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Reader Mode"
                  aria-pressed={readerMode}
                  onClick={onToggleReaderMode}
                  className={READER_ICON_BUTTON_CLASS}
                >
                  <BookOpen className="size-4" strokeWidth={1.75} />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">Reader Mode (R)</TooltipContent>
            </Tooltip>
          ) : null}

          {fullscreenSupported && onToggleFullscreen ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                  aria-pressed={isFullscreen}
                  onClick={onToggleFullscreen}
                  className={READER_ICON_BUTTON_CLASS}
                >
                  {isFullscreen ? (
                    <Minimize2 className="size-4" strokeWidth={1.75} />
                  ) : (
                    <Maximize2 className="size-4" strokeWidth={1.75} />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {isFullscreen ? "Exit fullscreen (F)" : "Fullscreen (F)"}
              </TooltipContent>
            </Tooltip>
          ) : null}

          {moreMenu}
        </nav>
      </header>
    </TooltipProvider>
  );
}
