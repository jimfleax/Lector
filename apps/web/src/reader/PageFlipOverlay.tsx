import { cn } from "@/lib/utils.js";
import type { PageFlipState } from "./usePageFlipTransition.js";

export interface PageFlipOverlayProps {
  readonly flipState: PageFlipState | null;
  readonly columns: 1 | 2;
  readonly isDark?: boolean | undefined;
  readonly className?: string | undefined;
}

/**
 * Minimal, GPU-composited CSS 3D page-turn overlay placed above `#lector-book-content`.
 *
 * - Never intercepts pointer events (`pointer-events-none`) or clones live iframe DOM.
 * - Zero auto-folding corners on hover/proximity.
 * - Uses theme CSS custom properties (`--reader-canvas`, `--reader-surface`, `--reader-ink`)
 *   so dark and light themes stay calm and natural.
 */
export function PageFlipOverlay({
  flipState,
  columns,
  isDark = false,
  className,
}: PageFlipOverlayProps) {
  if (!flipState) {
    return null;
  }

  const isNext = flipState.direction === "next";
  const isTwoCol = columns === 2;

  const leafAnimationClass = isTwoCol
    ? isNext
      ? "lector-flip-leaf-next-2col"
      : "lector-flip-leaf-prev-2col"
    : isNext
      ? "lector-flip-leaf-next-1col"
      : "lector-flip-leaf-prev-1col";

  return (
    <div
      key={flipState.id}
      aria-hidden="true"
      data-testid="page-flip-overlay"
      data-direction={flipState.direction}
      data-columns={columns}
      data-dark={isDark ? "true" : "false"}
      className={cn("pointer-events-none absolute inset-0 z-[5] overflow-hidden", className)}
      style={{ perspective: "1800px" }}
    >
      {isTwoCol ? (
        <div className="lector-flip-spine absolute inset-y-0 left-1/2 -translate-x-1/2" />
      ) : null}
      <div
        className={cn(
          "lector-flip-leaf absolute inset-y-0",
          isTwoCol ? "w-1/2" : "w-full",
          isTwoCol
            ? isNext
              ? "left-1/2 origin-left"
              : "left-0 origin-right"
            : isNext
              ? "left-0 origin-left"
              : "left-0 origin-right",
          leafAnimationClass,
        )}
      />
    </div>
  );
}
