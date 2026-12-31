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
import type { ReaderTopBarActionDescriptor } from "./reader-actions.js";
import { READER_TOUCH_HIT_TARGET_CLASS } from "./reader-ui-constants.js";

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

const READER_ICON_BUTTON_CLASS = cn(
  "size-8 rounded-[10px] text-[var(--reader-muted)] transition-colors hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] focus-visible:outline-[var(--reader-accent)] aria-pressed:bg-[var(--reader-accent-soft)] aria-pressed:text-[var(--reader-accent)]",
  READER_TOUCH_HIT_TARGET_CLASS,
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
  const secondaryActions: ReaderTopBarActionDescriptor[] = [];
  if (!compactMode) {
    if (onToggleLookup) {
      secondaryActions.push({
        id: "lookup",
        ariaLabel: "Lookup",
        tooltip: "Lookup",
        menuLabel: lookupOpen ? "Hide lookup" : "Lookup",
        pressed: lookupOpen,
        sidebarToggle: true,
        icon: <Sparkles className="size-4" strokeWidth={1.75} aria-hidden="true" />,
        onClick: onToggleLookup,
      });
    }
    if (onToggleAnnotations) {
      secondaryActions.push({
        id: "annotations",
        ariaLabel: "Annotations",
        tooltip: "Annotations (A)",
        menuLabel: annotationsOpen ? "Hide annotations" : "Annotations",
        pressed: annotationsOpen,
        sidebarToggle: true,
        icon: <MessageSquareText className="size-4" strokeWidth={1.75} aria-hidden="true" />,
        onClick: onToggleAnnotations,
      });
    }
    if (onToggleReadAloud) {
      secondaryActions.push({
        id: "read-aloud",
        ariaLabel: "Read aloud",
        tooltip: ttsActive ? "Pause / resume read aloud (L)" : "Read aloud (L)",
        menuLabel: ttsActive ? "Pause read aloud" : "Read aloud",
        pressed: ttsActive,
        icon: <Headphones className="size-4" strokeWidth={1.75} aria-hidden="true" />,
        onClick: onToggleReadAloud,
      });
    }
    if (onBookmark) {
      secondaryActions.push({
        id: "bookmark",
        ariaLabel: "Bookmark",
        tooltip: "Bookmark (B)",
        menuLabel: bookmarked ? "Bookmarked" : "Bookmark",
        pressed: bookmarked,
        icon: (
          <Bookmark
            className="size-4"
            strokeWidth={1.75}
            fill={bookmarked ? "currentColor" : "none"}
            aria-hidden="true"
          />
        ),
        onClick: onBookmark,
      });
    }
    if (onToggleReaderMode) {
      secondaryActions.push({
        id: "reader-mode",
        ariaLabel: "Reader Mode",
        tooltip: "Reader Mode (R)",
        menuLabel: readerMode ? "Exit Reader Mode" : "Reader Mode",
        pressed: readerMode,
        icon: <BookOpen className="size-4" strokeWidth={1.75} aria-hidden="true" />,
        onClick: onToggleReaderMode,
      });
    }
    if (fullscreenSupported && onToggleFullscreen) {
      secondaryActions.push({
        id: "fullscreen",
        ariaLabel: isFullscreen ? "Exit fullscreen" : "Fullscreen",
        tooltip: isFullscreen ? "Exit fullscreen (F)" : "Fullscreen (F)",
        menuLabel: isFullscreen ? "Exit fullscreen" : "Fullscreen",
        pressed: isFullscreen,
        icon: isFullscreen ? (
          <Minimize2 className="size-4" strokeWidth={1.75} aria-hidden="true" />
        ) : (
          <Maximize2 className="size-4" strokeWidth={1.75} aria-hidden="true" />
        ),
        onClick: onToggleFullscreen,
      });
    }
  }

  const hasSecondaryControls =
    !compactMode && (secondaryActions.length > 0 || Boolean(mobileMenuExtras));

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
              READER_TOUCH_HIT_TARGET_CLASS,
            )}
          >
            <ArrowLeft className="size-4" strokeWidth={1.75} aria-hidden="true" />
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
                  <List className="size-4" strokeWidth={1.75} aria-hidden="true" />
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
                    READER_TOUCH_HIT_TARGET_CLASS,
                  )}
                >
                  <Minimize2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                  <span className="hidden sm:inline">Exit Reader Mode</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">Exit Reader Mode (R)</TooltipContent>
            </Tooltip>
          ) : null}

          {secondaryActions.map((action) => (
            <span key={action.id} className="hidden sm:inline-flex">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={action.ariaLabel}
                    aria-pressed={action.pressed}
                    {...(action.sidebarToggle ? { "data-sidebar-toggle": "true" } : {})}
                    onClick={action.onClick}
                    className={READER_ICON_BUTTON_CLASS}
                  >
                    {action.icon}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">{action.tooltip}</TooltipContent>
              </Tooltip>
            </span>
          ))}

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
                    <MoreHorizontal className="size-4" strokeWidth={1.75} aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  sideOffset={8}
                  style={themeVars}
                  className="min-w-48 max-h-[min(75dvh,560px)] overflow-y-auto border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[var(--reader-ink)]"
                >
                  {secondaryActions.map((action) => (
                    <DropdownMenuItem
                      key={action.id}
                      onSelect={action.onClick}
                      className="gap-2 text-[var(--reader-ink)] focus:bg-[var(--reader-surface)] focus:text-[var(--reader-ink)]"
                    >
                      {action.icon}
                      <span>{action.menuLabel}</span>
                    </DropdownMenuItem>
                  ))}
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
