import { ChevronLeft, ChevronRight, CircleHelp } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip.js";
import { cn } from "@/lib/utils.js";

export interface ReaderBottomBarProps {
  readonly progress: number;
  readonly chapterLabel?: string | undefined;
  readonly showPagination?: boolean | undefined;
  readonly onPrevPage?: (() => void) | undefined;
  readonly onNextPage?: (() => void) | undefined;
  readonly canPrev?: boolean | undefined;
  readonly canNext?: boolean | undefined;
  readonly onSeekProgress?: ((progression: number) => void) | undefined;
  readonly onOpenShortcuts?: (() => void) | undefined;
  readonly className?: string | undefined;
}

function clampProgress(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

export function ReaderBottomBar({
  progress,
  chapterLabel,
  showPagination = false,
  onPrevPage,
  onNextPage,
  canPrev = true,
  canNext = true,
  onSeekProgress,
  onOpenShortcuts,
  className,
}: ReaderBottomBarProps) {
  const clamped = clampProgress(progress);
  const percent = Math.round(clamped * 100);

  return (
    <TooltipProvider delayDuration={300}>
      <footer
        data-slot="reader-bottom-bar"
        className={cn(
          "flex h-10 w-full items-center gap-3 border-t border-[var(--reader-border)] bg-[var(--reader-canvas)]/88 px-3 font-sans text-[0.75rem] text-[var(--reader-muted)] backdrop-blur-md sm:px-4",
          className,
        )}
      >
        {showPagination ? (
          <div className="flex shrink-0 items-center gap-0.5">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Previous"
              disabled={!canPrev || !onPrevPage}
              onClick={onPrevPage}
              className="size-7 rounded-[8px] text-[var(--reader-muted)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] focus-visible:outline-[var(--reader-accent)]"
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
              className="size-7 rounded-[8px] text-[var(--reader-muted)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] focus-visible:outline-[var(--reader-accent)]"
            >
              <ChevronRight className="size-4" strokeWidth={1.75} />
            </Button>
          </div>
        ) : null}

        <div className="flex min-w-0 flex-1 items-center gap-3">
          {chapterLabel ? (
            <span
              title={chapterLabel}
              className="hidden max-w-[35%] truncate text-[0.75rem] text-[var(--reader-muted)] sm:inline"
            >
              {chapterLabel}
            </span>
          ) : null}

          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {onSeekProgress ? (
              <div className="relative flex h-1.5 flex-1 items-center overflow-hidden rounded-full bg-[var(--reader-surface)]">
                <div
                  className="h-full rounded-full bg-[var(--reader-accent)] transition-[width] duration-150"
                  style={{ width: `${percent}%` }}
                />
                <input
                  type="range"
                  aria-label="Reading progress"
                  min={0}
                  max={100}
                  step={1}
                  value={percent}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    if (Number.isFinite(next)) {
                      onSeekProgress(clampProgress(next / 100));
                    }
                  }}
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                />
              </div>
            ) : (
              <div
                role="progressbar"
                aria-label="Reading progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                className="relative flex h-1.5 flex-1 items-center overflow-hidden rounded-full bg-[var(--reader-surface)]"
              >
                <div
                  className="h-full rounded-full bg-[var(--reader-accent)] transition-[width] duration-150"
                  style={{ width: `${percent}%` }}
                />
              </div>
            )}

            <span
              aria-live="polite"
              className="shrink-0 font-medium tabular-nums text-[var(--reader-ink)]"
            >
              {percent}%
            </span>
          </div>
        </div>

        {onOpenShortcuts ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Keyboard shortcuts"
                onClick={onOpenShortcuts}
                className="size-7 shrink-0 rounded-[8px] text-[var(--reader-muted)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] focus-visible:outline-[var(--reader-accent)]"
              >
                <CircleHelp className="size-3.5" strokeWidth={1.75} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">Keyboard shortcuts (?)</TooltipContent>
          </Tooltip>
        ) : null}
      </footer>
    </TooltipProvider>
  );
}
