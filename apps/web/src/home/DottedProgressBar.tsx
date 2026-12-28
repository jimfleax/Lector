import { computeProgressDotCount } from "./home-helpers.js";

export interface DottedProgressBarProps {
  readonly title: string;
  readonly progress: number | null | undefined;
  readonly fileSizeBytes?: number | undefined;
}

export function DottedProgressBar({ title, progress, fileSizeBytes }: DottedProgressBarProps) {
  const safeProgress =
    progress !== null && progress !== undefined && Number.isFinite(progress)
      ? Math.min(1, Math.max(0, progress))
      : 0;
  const percent = Math.round(safeProgress * 100);
  const dotCount = computeProgressDotCount(fileSizeBytes);
  const filledDots = Math.round(safeProgress * dotCount);

  return (
    <div className="flex shrink-0 items-center gap-3">
      <div
        role="progressbar"
        aria-label={`${title} reading progress`}
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="flex items-center gap-[4px]"
      >
        {Array.from({ length: dotCount }, (_, index) => {
          const filled = index < filledDots;
          return (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: static positional progress dots
              key={index}
              aria-hidden="true"
              className="block size-[5px] rounded-full transition-colors duration-200"
              style={{
                backgroundColor: filled ? "var(--ns-accent)" : "var(--dot-inactive)",
              }}
            />
          );
        })}
      </div>
      <span
        className="w-[3ch] text-right text-[0.78rem] text-[var(--muted-foreground)] tabular-nums"
        style={{ fontFamily: "var(--font-sans)" }}
      >
        {percent}%
      </span>
    </div>
  );
}
