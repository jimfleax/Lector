import {
  BatteryLow,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Minimize2,
  Moon,
  Pause,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { Progress } from "@/components/ui/progress.js";
import { Slider } from "@/components/ui/slider.js";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip.js";
import { cn } from "@/lib/utils.js";
import { ReturnPositionPill } from "./ReturnPositionPill.js";
import {
  type JumpDot,
  RETURN_JUMP_THRESHOLD,
  type ReturnAnchor,
  formatReturnAnchorLabel,
} from "./return-anchor-store.js";

export interface ReaderBottomBarProps {
  readonly progress: number;
  readonly chapterLabel?: string | undefined;
  readonly displayLabel?: string | undefined;
  readonly displayTitle?: string | undefined;
  readonly onCycleMetric?: (() => void) | undefined;
  readonly pausedForIdle?: boolean | undefined;
  readonly screenAwakeNotice?: "low-battery" | "system-override" | null | undefined;
  readonly onOpenScreenSettings?: (() => void) | undefined;
  readonly showPagination?: boolean | undefined;
  readonly onPrevPage?: (() => void) | undefined;
  readonly onNextPage?: (() => void) | undefined;
  readonly canPrev?: boolean | undefined;
  readonly canNext?: boolean | undefined;
  readonly onSeekProgress?: ((progression: number) => void) | undefined;
  readonly onOpenShortcuts?: (() => void) | undefined;
  readonly returnAnchor?: ReturnAnchor | null | undefined;
  readonly recentJumpDots?: readonly JumpDot[] | undefined;
  readonly onReturnToPrevious?: (() => void) | undefined;
  readonly onStayHere?: (() => void) | undefined;
  readonly onJumpToDot?: ((dot: JumpDot) => void) | undefined;
  readonly onExitReaderMode?: (() => void) | undefined;
  readonly className?: string | undefined;
}

function clampProgress(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

const BOTTOM_ICON_BUTTON_CLASS =
  "relative size-7 rounded-[8px] text-[var(--reader-muted)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] focus-visible:outline-[var(--reader-accent)] [@media(pointer:coarse)]:min-h-10 [@media(pointer:coarse)]:min-w-10 [@media(pointer:coarse)]:before:content-[''] [@media(pointer:coarse)]:before:absolute [@media(pointer:coarse)]:before:left-1/2 [@media(pointer:coarse)]:before:top-1/2 [@media(pointer:coarse)]:before:-translate-x-1/2 [@media(pointer:coarse)]:before:-translate-y-1/2 [@media(pointer:coarse)]:before:size-11";

export function ReaderBottomBar({
  progress,
  chapterLabel,
  displayLabel,
  displayTitle,
  onCycleMetric,
  pausedForIdle = false,
  screenAwakeNotice = null,
  onOpenScreenSettings,
  showPagination = false,
  onPrevPage,
  onNextPage,
  canPrev = true,
  canNext = true,
  onSeekProgress,
  onOpenShortcuts,
  returnAnchor = null,
  recentJumpDots,
  onReturnToPrevious,
  onStayHere,
  onJumpToDot,
  onExitReaderMode,
  className,
}: ReaderBottomBarProps) {
  const clamped = clampProgress(progress);
  const percent = Math.round(clamped * 100);
  const metricText = displayLabel ?? `${percent}%`;
  const visibleTrailDots = (recentJumpDots ?? []).filter((dot) => {
    if (!returnAnchor) {
      return true;
    }
    return (
      Math.abs(clampProgress(dot.progress) - clampProgress(returnAnchor.progress)) >=
      RETURN_JUMP_THRESHOLD
    );
  });
  const hasTrackMarkers = Boolean(returnAnchor) || visibleTrailDots.length > 0;
  const showReturnPill = Boolean(returnAnchor && (onReturnToPrevious || onStayHere));

  const footer = (
    <footer
      data-slot="reader-bottom-bar"
      className={cn(
        "flex h-9 w-full items-center gap-1.5 border-t border-[var(--reader-border)] bg-[var(--reader-canvas)]/88 pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] font-sans text-[0.75rem] text-[var(--reader-muted)] backdrop-blur-md [@media(pointer:coarse)]:h-10 sm:gap-3 sm:px-4 md:h-10 md:[@media(pointer:coarse)]:h-11",
        className,
      )}
    >
      {showPagination ? (
        <div className="flex shrink-0 items-center gap-0.5 [@media(pointer:coarse)]:gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Previous"
            disabled={!canPrev || !onPrevPage}
            onClick={onPrevPage}
            className={BOTTOM_ICON_BUTTON_CLASS}
          >
            <ChevronLeft className="size-4" strokeWidth={1.75} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Next"
            disabled={!canNext || !onNextPage}
            onClick={onNextPage}
            className={BOTTOM_ICON_BUTTON_CLASS}
          >
            <ChevronRight className="size-4" strokeWidth={1.75} />
          </Button>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-3">
        {chapterLabel ? (
          <span
            title={chapterLabel}
            className="hidden max-w-[35%] truncate text-[0.75rem] text-[var(--reader-muted)] sm:inline"
          >
            {chapterLabel}
          </span>
        ) : null}

        <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2.5">
          <div className="relative flex min-w-0 flex-1 items-center [@media(pointer:coarse)]:py-2.5">
            {onSeekProgress ? (
              <Slider
                aria-label="Reading progress"
                min={0}
                max={100}
                step={1}
                value={[percent]}
                onValueChange={([next]) => {
                  if (typeof next === "number" && Number.isFinite(next)) {
                    onSeekProgress(clampProgress(next / 100));
                  }
                }}
                className="flex-1"
              />
            ) : (
              <Progress
                aria-label="Reading progress"
                value={percent}
                max={100}
                className="h-1.5 flex-1 bg-[var(--reader-surface)]"
                indicatorClassName="bg-[var(--reader-accent)]"
              />
            )}

            {hasTrackMarkers ? (
              <div
                data-slot="reader-progress-markers"
                className="pointer-events-none absolute inset-x-0 top-1/2 h-0"
              >
                {visibleTrailDots.map((dot) => {
                  const dotLeft = `${clampProgress(dot.progress) * 100}%`;
                  const dotLabel = formatReturnAnchorLabel(dot);
                  const dotAriaLabel = `Jump to previous position: ${dotLabel}`;
                  return onJumpToDot ? (
                    <button
                      key={dot.id}
                      type="button"
                      data-slot="recent-jump-dot"
                      aria-label={dotAriaLabel}
                      title={dotAriaLabel}
                      onClick={() => onJumpToDot(dot)}
                      style={{ left: dotLeft }}
                      className="pointer-events-auto absolute top-0 size-2 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full bg-[var(--reader-muted)]/45 ring-1 ring-[var(--reader-canvas)] transition-transform hover:scale-125 hover:bg-[var(--reader-accent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--reader-accent)]"
                    />
                  ) : (
                    <span
                      key={dot.id}
                      role="img"
                      data-slot="recent-jump-dot"
                      aria-label={dotAriaLabel}
                      title={dotAriaLabel}
                      style={{ left: dotLeft }}
                      className="pointer-events-auto absolute top-0 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--reader-muted)]/45 ring-1 ring-[var(--reader-canvas)]"
                    />
                  );
                })}

                {returnAnchor
                  ? (() => {
                      const anchorLeft = `${clampProgress(returnAnchor.progress) * 100}%`;
                      const anchorLabel = formatReturnAnchorLabel(returnAnchor);
                      const anchorAriaLabel =
                        returnAnchor.source === "cloud-sync"
                          ? `Go to synced ${anchorLabel}`
                          : `Return to ${anchorLabel}`;
                      return onReturnToPrevious ? (
                        <button
                          type="button"
                          data-slot="return-anchor-dot"
                          aria-label={anchorAriaLabel}
                          title={anchorAriaLabel}
                          onClick={onReturnToPrevious}
                          style={{ left: anchorLeft }}
                          className="pointer-events-auto absolute top-0 size-3 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full border-2 border-[var(--reader-accent)] bg-[var(--reader-canvas)] shadow-xs transition-transform hover:scale-125 hover:bg-[var(--reader-accent-soft)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--reader-accent)]"
                        />
                      ) : (
                        <span
                          role="img"
                          data-slot="return-anchor-dot"
                          aria-label={anchorAriaLabel}
                          title={anchorAriaLabel}
                          style={{ left: anchorLeft }}
                          className="pointer-events-auto absolute top-0 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--reader-accent)] bg-[var(--reader-canvas)] shadow-xs"
                        />
                      );
                    })()
                  : null}
              </div>
            ) : null}
          </div>

          {onCycleMetric ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Switch progress display"
                  aria-live="polite"
                  title={displayTitle ?? "Click to switch progress display"}
                  onClick={onCycleMetric}
                  className="shrink-0 cursor-pointer rounded-[7px] px-1.5 py-0.5 font-medium tabular-nums text-[var(--reader-ink)] transition-colors hover:bg-[var(--reader-surface)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--reader-accent)]"
                >
                  {metricText}
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">
                {displayTitle ?? "Click to switch progress display"}
              </TooltipContent>
            </Tooltip>
          ) : (
            <span
              aria-live="polite"
              className="shrink-0 font-medium tabular-nums text-[var(--reader-ink)]"
            >
              {metricText}
            </span>
          )}
        </div>

        {pausedForIdle ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                data-slot="reader-idle-indicator"
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--reader-surface)] px-2 py-0.5 text-[0.6875rem] font-medium text-[var(--reader-muted)]"
              >
                <Pause className="size-2.5" strokeWidth={2} aria-hidden="true" />
                <span>Paused</span>
              </span>
            </TooltipTrigger>
            <TooltipContent side="top">
              Timer paused while idle — turn a page to resume
            </TooltipContent>
          </Tooltip>
        ) : null}

        {screenAwakeNotice === "low-battery" || screenAwakeNotice === "system-override" ? (
          <Tooltip>
            <TooltipTrigger asChild>
              {onOpenScreenSettings ? (
                <button
                  type="button"
                  data-slot="reader-screen-awake-indicator"
                  aria-label={
                    screenAwakeNotice === "low-battery"
                      ? "Battery saver: keep screen on paused to save battery. Open display settings."
                      : "Sleep allowed: your device paused keep screen on. Open display settings to retry."
                  }
                  onClick={onOpenScreenSettings}
                  className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[var(--reader-surface)] text-[var(--reader-muted)] transition-colors hover:text-[var(--reader-ink)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--reader-accent)]"
                >
                  {screenAwakeNotice === "low-battery" ? (
                    <BatteryLow className="size-3.5" strokeWidth={2} aria-hidden="true" />
                  ) : (
                    <Moon className="size-3" strokeWidth={2} aria-hidden="true" />
                  )}
                </button>
              ) : (
                <span
                  role="img"
                  data-slot="reader-screen-awake-indicator"
                  aria-label={
                    screenAwakeNotice === "low-battery"
                      ? "Battery saver: keep screen on paused to save battery."
                      : "Sleep allowed: your device paused keep screen on."
                  }
                  className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--reader-surface)] text-[var(--reader-muted)]"
                >
                  {screenAwakeNotice === "low-battery" ? (
                    <BatteryLow className="size-3.5" strokeWidth={2} aria-hidden="true" />
                  ) : (
                    <Moon className="size-3" strokeWidth={2} aria-hidden="true" />
                  )}
                </span>
              )}
            </TooltipTrigger>
            <TooltipContent side="top">
              {screenAwakeNotice === "low-battery"
                ? "Battery saver — keep screen on paused to save battery"
                : "Sleep allowed — your device paused keep screen on"}
            </TooltipContent>
          </Tooltip>
        ) : null}
      </div>

      {onExitReaderMode ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Exit Reader Mode"
              onClick={onExitReaderMode}
              className="relative h-7 shrink-0 gap-1 rounded-[8px] px-2 text-[0.75rem] font-medium text-[var(--reader-ink)] hover:bg-[var(--reader-surface)] focus-visible:outline-[var(--reader-accent)] [@media(pointer:coarse)]:min-h-10 [@media(pointer:coarse)]:before:content-[''] [@media(pointer:coarse)]:before:absolute [@media(pointer:coarse)]:before:left-1/2 [@media(pointer:coarse)]:before:top-1/2 [@media(pointer:coarse)]:before:-translate-x-1/2 [@media(pointer:coarse)]:before:-translate-y-1/2 [@media(pointer:coarse)]:before:h-11 [@media(pointer:coarse)]:before:w-full"
            >
              <Minimize2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span className="hidden sm:inline">Exit Reader Mode</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">Exit Reader Mode (R)</TooltipContent>
        </Tooltip>
      ) : null}

      {onOpenShortcuts ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Keyboard shortcuts"
              onClick={onOpenShortcuts}
              className={cn(
                BOTTOM_ICON_BUTTON_CLASS,
                "shrink-0 [@media(hover:none)_and_(pointer:coarse)]:hidden",
              )}
            >
              <CircleHelp className="size-3.5" strokeWidth={1.75} />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">Keyboard shortcuts (?)</TooltipContent>
        </Tooltip>
      ) : null}
    </footer>
  );

  return (
    <TooltipProvider delayDuration={300}>
      {showReturnPill && returnAnchor ? (
        <div data-slot="reader-bottom-bar-container" className="flex w-full flex-col">
          <ReturnPositionPill
            returnAnchor={returnAnchor}
            currentProgress={clamped}
            onReturn={onReturnToPrevious ?? (() => {})}
            onStayHere={onStayHere ?? (() => {})}
          />
          {footer}
        </div>
      ) : (
        footer
      )}
    </TooltipProvider>
  );
}
