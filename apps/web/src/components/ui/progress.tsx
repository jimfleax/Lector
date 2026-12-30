import type * as React from "react";
import { cn } from "@/lib/utils.js";

export interface ProgressProps extends React.ComponentProps<"div"> {
  readonly value?: number | null;
  readonly max?: number;
  readonly indicatorClassName?: string;
}

function Progress({
  className,
  value = 0,
  max = 100,
  indicatorClassName,
  ...props
}: ProgressProps) {
  const safeMax = Number.isFinite(max) && max > 0 ? max : 100;
  const isIndeterminate = value === null;
  const safeValue =
    !isIndeterminate && typeof value === "number" && Number.isFinite(value)
      ? Math.max(0, Math.min(safeMax, value))
      : 0;
  const percent = (safeValue / safeMax) * 100;

  return (
    <div
      data-slot="progress"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={isIndeterminate ? undefined : Math.round(safeValue)}
      className={cn(
        "relative h-2 w-full overflow-hidden rounded-full bg-[var(--dot-inactive)]",
        className,
      )}
      {...props}
    >
      <div
        data-slot="progress-indicator"
        className={cn(
          "h-full w-full flex-1 rounded-full bg-[var(--ns-accent)] transition-[transform,width] duration-200",
          indicatorClassName,
        )}
        style={{ transform: `translateX(-${100 - percent}%)` }}
      />
    </div>
  );
}

export { Progress };
