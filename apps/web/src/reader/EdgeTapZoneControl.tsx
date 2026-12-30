import { ChevronLeft, ChevronRight } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group.js";
import { cn } from "@/lib/utils.js";
import {
  EDGE_TAP_THRESHOLDS,
  EDGE_TAP_THRESHOLD_RATIOS,
  type EdgeTapThreshold,
  isEdgeTapThreshold,
} from "./useReaderTouchNav.js";

export interface EdgeTapZoneControlProps {
  readonly value: EdgeTapThreshold;
  readonly onChange: (value: EdgeTapThreshold) => void;
  readonly className?: string | undefined;
}

const THRESHOLD_LABELS: Readonly<Record<EdgeTapThreshold, string>> = {
  narrow: "Narrow",
  medium: "Medium",
  wide: "Wide",
};

const SEGMENT_BUTTON_CLASS =
  "inline-flex h-8 flex-1 cursor-pointer items-center justify-center rounded-[9px] px-2.5 font-sans text-[0.75rem] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--reader-accent)] data-[state=on]:bg-[var(--reader-accent-soft)] data-[state=on]:text-[var(--reader-accent)] text-[var(--reader-muted)] hover:bg-[var(--reader-canvas)]/60 hover:text-[var(--reader-ink)] [@media(pointer:coarse)]:min-h-10";

export interface EdgeTapZoneIllustrationProps {
  readonly threshold: EdgeTapThreshold;
  readonly className?: string | undefined;
}

/**
 * Miniature book-page diagram illustrating left/right touch tap zones
 * relative to the protected center reading & text-selection area.
 */
export function EdgeTapZoneIllustration({ threshold, className }: EdgeTapZoneIllustrationProps) {
  const edgePercent = Math.round(EDGE_TAP_THRESHOLD_RATIOS[threshold] * 100);
  const centerPercent = 100 - edgePercent * 2;

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <div
        role="img"
        aria-label={`Page tap zones: ${edgePercent}% left for previous page, ${centerPercent}% center reading area, ${edgePercent}% right for next page`}
        data-slot="edge-tap-illustration"
        data-threshold={threshold}
        className="flex h-[76px] w-full overflow-hidden rounded-[12px] border border-[var(--reader-border)] bg-[var(--reader-canvas)]"
      >
        <div
          data-zone="prev"
          style={{ width: `${edgePercent}%` }}
          className="flex flex-col items-center justify-center gap-0.5 border-r border-dashed border-[var(--reader-accent)]/45 bg-[var(--reader-accent-soft)] text-[var(--reader-accent)] transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
        >
          <ChevronLeft className="size-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
          <span className="font-sans text-[0.5625rem] font-medium leading-none tracking-[0.02em]">
            Prev
          </span>
        </div>

        <div
          data-zone="center"
          style={{ width: `${centerPercent}%` }}
          aria-hidden="true"
          className="flex flex-col items-center justify-center gap-1.5 bg-[var(--reader-canvas)] px-3 transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
        >
          <span className="h-[3px] w-full rounded-full bg-[var(--reader-border)]" />
          <span className="h-[3px] w-[88%] self-start rounded-full bg-[var(--reader-border)]" />
          <span className="h-[3px] w-[94%] self-start rounded-full bg-[var(--reader-border)]" />
          <span className="h-[3px] w-[66%] self-start rounded-full bg-[var(--reader-border)]" />
        </div>

        <div
          data-zone="next"
          style={{ width: `${edgePercent}%` }}
          className="flex flex-col items-center justify-center gap-0.5 border-l border-dashed border-[var(--reader-accent)]/45 bg-[var(--reader-accent-soft)] text-[var(--reader-accent)] transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
        >
          <ChevronRight className="size-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
          <span className="font-sans text-[0.5625rem] font-medium leading-none tracking-[0.02em]">
            Next
          </span>
        </div>
      </div>

      <p className="m-0 text-center font-sans text-[0.6875rem] leading-snug tabular-nums text-[var(--reader-muted)]">
        {edgePercent}% left · {centerPercent}% center · {edgePercent}% right
      </p>
    </div>
  );
}

/**
 * Three-level preference control (`Narrow` / `Medium` / `Wide`) with a live
 * visual diagram showing touch-screen side-edge page-turn tap zones.
 */
export function EdgeTapZoneControl({ value, onChange, className }: EdgeTapZoneControlProps) {
  return (
    <section aria-label="Touch edge zones" className={cn("flex flex-col gap-2.5", className)}>
      <span className="font-sans text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-[var(--reader-muted)]">
        Touch edge zones
      </span>

      <EdgeTapZoneIllustration threshold={value} />

      <ToggleGroup
        type="single"
        aria-label="Touch edge tap threshold"
        value={value}
        onValueChange={(next) => {
          if (isEdgeTapThreshold(next)) {
            onChange(next);
          }
        }}
        className="flex w-full gap-1 rounded-[11px] bg-[var(--reader-surface)] p-1"
      >
        {EDGE_TAP_THRESHOLDS.map((level) => (
          <ToggleGroupItem key={level} value={level} className={SEGMENT_BUTTON_CLASS}>
            {THRESHOLD_LABELS[level]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      <p className="m-0 text-[0.6875rem] leading-snug text-[var(--reader-muted)]">
        Tap the left or right edge on touch screens to turn pages.
      </p>
    </section>
  );
}
