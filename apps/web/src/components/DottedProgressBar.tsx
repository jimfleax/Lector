import type { BookFormat } from "@lector/contracts";
import { type ShelfLengthScale, computeProgressDotCount } from "../home/home-helpers.js";

export interface DottedProgressBarProps {
  readonly title: string;
  readonly progress: number | null | undefined;
  readonly fileSizeBytes?: number | undefined;
  readonly format?: BookFormat | undefined;
  /** True word/page count when persisted; overrides file-size heuristic automatically. */
  readonly lengthUnits?: number | undefined;
  readonly shelfScale?: ShelfLengthScale | null | undefined;
}

export function DottedProgressBar({
  title,
  progress,
  fileSizeBytes,
  format,
  lengthUnits,
  shelfScale,
}: DottedProgressBarProps) {
  const safeProgress =
    progress !== null && progress !== undefined && Number.isFinite(progress)
      ? Math.min(1, Math.max(0, progress))
      : 0;
  const percent = Math.round(safeProgress * 100);
  const dotCount = computeProgressDotCount(fileSizeBytes, { format, lengthUnits, shelfScale });
  const filledDots = Math.round(safeProgress * dotCount);
  const hasLengthHint =
    (lengthUnits !== undefined && Number.isFinite(lengthUnits) && lengthUnits > 0) ||
    (fileSizeBytes !== undefined && Number.isFinite(fileSizeBytes) && fileSizeBytes > 0);
  const progressTitle = hasLengthHint
    ? lengthUnits !== undefined
      ? `${percent}% read · bar length reflects book length`
      : `${percent}% read · bar length reflects approximate book length`
    : `${percent}% read`;

  return (
    <div
      title={progressTitle}
      className="flex max-w-full min-w-0 shrink-0 flex-wrap items-center justify-end gap-2 sm:flex-nowrap sm:gap-3"
    >
      <div
        role="progressbar"
        aria-label={`${title} reading progress`}
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="flex min-w-0 flex-wrap items-center justify-end gap-[2px] sm:flex-nowrap sm:gap-[4px]"
      >
        {Array.from({ length: dotCount }, (_, index) => {
          const filled = index < filledDots;
          return (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: static positional progress dots
              key={index}
              aria-hidden="true"
              className="block size-[4px] shrink-0 rounded-full transition-colors duration-200 sm:size-[5px]"
              style={{
                backgroundColor: filled ? "var(--ns-accent)" : "var(--dot-inactive)",
              }}
            />
          );
        })}
      </div>
      <span
        className="w-[3ch] shrink-0 text-right text-[0.78rem] text-[var(--muted-foreground)] tabular-nums"
        style={{ fontFamily: "var(--font-sans)" }}
      >
        {percent}%
      </span>
    </div>
  );
}
