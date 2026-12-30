import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  Headphones,
  List,
  Maximize2,
  MessageSquareText,
  Minimize2,
  MoreHorizontal,
  Sparkles,
} from "lucide-react";
import type * as React from "react";
import { Button } from "@/components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.js";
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
  readonly ttsActive?: boolean | undefined;
  readonly onToggleReadAloud?: (() => void) | undefined;
  readonly bookmarked?: boolean | undefined;
  readonly onBookmark?: (() => void) | undefined;
  readonly readerMode?: boolean | undefined;
  readonly onToggleReaderMode?: (() => void) | undefined;
  readonly compactMode?: boolean | undefined;
  readonly onExitReaderMode?: (() => void) | undefined;
  readonly isFullscreen?: boolean | undefined;
  readonly fullscreenSupported?: boolean | undefined;
  readonly onToggleFullscreen?: (() => void) | undefined;
  readonly moreMenu?: React.ReactNode;
  readonly mobileMenuExtras?: React.ReactNode;
  readonly themeVars?: React.CSSProperties | undefined;
  readonly className?: string | undefined;
}

const TOUCH_HIT_AREA_CLASS =
  "relative [@media(pointer:coarse)]:min-h-10 [@media(pointer:coarse)]:min-w-10 [@media(pointer:coarse)]:before:content-[''] [@media(pointer:coarse)]:before:absolute [@media(pointer:coarse)]:before:left-1/2 [@media(pointer:coarse)]:before:top-1/2 [@media(pointer:coarse)]:before:-translate-x-1/2 [@media(pointer:coarse)]:before:-translate-y-1/2 [@media(pointer:coarse)]:before:size-11";

const READER_ICON_BUTTON_CLASS = cn(
  "size-8 rounded-[10px] text-[var(--reader-muted)] transition-colors hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] focus-visible:outline-[var(--reader-accent)] aria-pressed:bg-[var(--reader-accent-soft)] aria-pressed:text-[var(--reader-accent)]",
  TOUCH_HIT_AREA_CLASS,
);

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
  ttsActive = false,
  onToggleReadAloud,
  bookmarked = false,
  onBookmark,
  readerMode = false,
  onToggleReaderMode,
  compactMode = false,
  onExitReaderMode,
  isFullscreen = false,
  fullscreenSupported = false,
  onToggleFullscreen,
  moreMenu,
  mobileMenuExtras,
  themeVars,
  className,
}: ReaderTopBarProps) {
  const hasSecondaryControls =
    !compactMode &&
    Boolean(
      onToggleLookup ||
        onToggleAnnotations ||
        onToggleReadAloud ||
        onBookmark ||
        onToggleReaderMode ||
        (fullscreenSupported && onToggleFullscreen) ||
        mobileMenuExtras,
    );

  const handleExitReaderMode = onExitReaderMode ?? onToggleReaderMode;

  return (
    <TooltipProvider delayDuration={300}>
      <header
        data-slot="reader-top-bar"
        data-compact={compactMode ? "true" : undefined}
        className={cn(
          "flex h-[2.625rem] w-full items-center justify-between gap-1.5 border-b border-[var(--reader-border)] bg-[var(--reader-canvas)]/88 pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] font-sans text-[var(--reader-ink)] backdrop-blur-md sm:gap-3 sm:px-4 md:h-12",
          className,
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onBack}
            aria-label="Back to library"
            className={cn(
              "h-8 shrink-0 gap-1.5 rounded-[10px] px-1.5 text-[0.8125rem] font-medium text-[var(--reader-muted)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] focus-visible:outline-[var(--reader-accent)] sm:px-2",
              TOUCH_HIT_AREA_CLASS,
            )}
          >
            <ArrowLeft className="size-4" strokeWidth={1.75} />
            <span className="hidden sm:inline">Back to library</span>
          </Button>

          {coverUrl ? (
            <span className="hidden shrink-0 sm:inline-flex">
              <BookPoster title={title} coverUrl={coverUrl} size="xs" />
            </span>
          ) : null}

          <h1
            title={title}
            className="m-0 min-w-0 truncate font-display text-[0.9375rem] font-medium leading-none tracking-[-0.01em] text-[var(--reader-ink)] sm:text-[1.125rem]"
          >
            {title}
          </h1>
        </div>

        <nav
          aria-label="Reader controls"
          className="flex shrink-0 items-center gap-0.5 [@media(pointer:coarse)]:gap-0.5 sm:gap-1"
        >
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

          {fontPopover ? (
            <span className={compactMode ? "inline-flex" : "hidden sm:inline-flex"}>
              {fontPopover}
            </span>
          ) : null}

          {compactMode && handleExitReaderMode ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label="Exit Reader Mode"
                  onClick={handleExitReaderMode}
                  className={cn(
                    "h-8 shrink-0 gap-1.5 rounded-[10px] px-2 text-[0.75rem] font-medium text-[var(--reader-ink)] hover:bg-[var(--reader-surface)] focus-visible:outline-[var(--reader-accent)]",
                    TOUCH_HIT_AREA_CLASS,
                  )}
                >
                  <Minimize2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span className="hidden sm:inline">Exit Reader Mode</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">Exit Reader Mode (R)</TooltipContent>
            </Tooltip>
          ) : null}

          {!compactMode && onToggleLookup ? (
            <span className="hidden sm:inline-flex">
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
            </span>
          ) : null}

          {!compactMode && onToggleAnnotations ? (
            <span className="hidden sm:inline-flex">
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
            </span>
          ) : null}

          {!compactMode && onToggleReadAloud ? (
            <span className="hidden sm:inline-flex">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Read aloud"
                    aria-pressed={ttsActive}
                    onClick={onToggleReadAloud}
                    className={READER_ICON_BUTTON_CLASS}
                  >
                    <Headphones className="size-4" strokeWidth={1.75} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  {ttsActive ? "Pause / resume read aloud (L)" : "Read aloud (L)"}
                </TooltipContent>
              </Tooltip>
            </span>
          ) : null}

          {!compactMode && onBookmark ? (
            <span className="hidden sm:inline-flex">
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
            </span>
          ) : null}

          {!compactMode && onToggleReaderMode ? (
            <span className="hidden sm:inline-flex">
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
            </span>
          ) : null}

          {!compactMode && fullscreenSupported && onToggleFullscreen ? (
            <span className="hidden sm:inline-flex">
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
            </span>
          ) : null}

          {hasSecondaryControls ? (
            <span className="inline-flex sm:hidden">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="More reader options"
                    className={READER_ICON_BUTTON_CLASS}
                  >
                    <MoreHorizontal className="size-4" strokeWidth={1.75} />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  sideOffset={8}
                  style={themeVars}
                  className="min-w-48 max-h-[min(75dvh,560px)] overflow-y-auto border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[var(--reader-ink)]"
                >
                  {onToggleLookup ? (
                    <DropdownMenuItem
                      onSelect={onToggleLookup}
                      className="gap-2 text-[var(--reader-ink)] focus:bg-[var(--reader-surface)] focus:text-[var(--reader-ink)]"
                    >
                      <Sparkles className="size-4" strokeWidth={1.75} aria-hidden="true" />
                      <span>{lookupOpen ? "Hide lookup" : "Lookup"}</span>
                    </DropdownMenuItem>
                  ) : null}
                  {!compactMode && onToggleAnnotations ? (
                    <DropdownMenuItem
                      onSelect={onToggleAnnotations}
                      className="gap-2 text-[var(--reader-ink)] focus:bg-[var(--reader-surface)] focus:text-[var(--reader-ink)]"
                    >
                      <MessageSquareText className="size-4" strokeWidth={1.75} aria-hidden="true" />
                      <span>{annotationsOpen ? "Hide annotations" : "Annotations"}</span>
                    </DropdownMenuItem>
                  ) : null}
                  {!compactMode && onToggleReadAloud ? (
                    <DropdownMenuItem
                      onSelect={onToggleReadAloud}
                      className="gap-2 text-[var(--reader-ink)] focus:bg-[var(--reader-surface)] focus:text-[var(--reader-ink)]"
                    >
                      <Headphones className="size-4" strokeWidth={1.75} aria-hidden="true" />
                      <span>{ttsActive ? "Pause read aloud" : "Read aloud"}</span>
                    </DropdownMenuItem>
                  ) : null}
                  {!compactMode && onBookmark ? (
                    <DropdownMenuItem
                      onSelect={onBookmark}
                      className="gap-2 text-[var(--reader-ink)] focus:bg-[var(--reader-surface)] focus:text-[var(--reader-ink)]"
                    >
                      <Bookmark
                        className="size-4"
                        strokeWidth={1.75}
                        fill={bookmarked ? "currentColor" : "none"}
                        aria-hidden="true"
                      />
                      <span>{bookmarked ? "Bookmarked" : "Bookmark"}</span>
                    </DropdownMenuItem>
                  ) : null}
                  {!compactMode && onToggleReaderMode ? (
                    <DropdownMenuItem
                      onSelect={onToggleReaderMode}
                      className="gap-2 text-[var(--reader-ink)] focus:bg-[var(--reader-surface)] focus:text-[var(--reader-ink)]"
                    >
                      <BookOpen className="size-4" strokeWidth={1.75} aria-hidden="true" />
                      <span>{readerMode ? "Exit Reader Mode" : "Reader Mode"}</span>
                    </DropdownMenuItem>
                  ) : null}
                  {!compactMode && fullscreenSupported && onToggleFullscreen ? (
                    <DropdownMenuItem
                      onSelect={onToggleFullscreen}
                      className="gap-2 text-[var(--reader-ink)] focus:bg-[var(--reader-surface)] focus:text-[var(--reader-ink)]"
                    >
                      {isFullscreen ? (
                        <Minimize2 className="size-4" strokeWidth={1.75} aria-hidden="true" />
                      ) : (
                        <Maximize2 className="size-4" strokeWidth={1.75} aria-hidden="true" />
                      )}
                      <span>{isFullscreen ? "Exit fullscreen" : "Fullscreen"}</span>
                    </DropdownMenuItem>
                  ) : null}
                  {mobileMenuExtras ? (
                    <>
                      <DropdownMenuSeparator className="bg-[var(--reader-border)]" />
                      {mobileMenuExtras}
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </span>
          ) : null}

          {!compactMode && moreMenu ? (
            <span className={hasSecondaryControls ? "hidden sm:inline-flex" : "inline-flex"}>
              {moreMenu}
            </span>
          ) : null}
        </nav>
      </header>
    </TooltipProvider>
  );
}
