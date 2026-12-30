import { Cloud, Undo2 } from "lucide-react";
import { cn } from "@/lib/utils.js";
import {
  type CloudProgressConflict,
  type ReturnAnchor,
  formatReturnAnchorLabel,
  formatReturnDelta,
} from "./return-anchor-store.js";

export interface ReturnPositionPillProps {
  readonly returnAnchor: ReturnAnchor;
  readonly currentProgress?: number | undefined;
  readonly onReturn: () => void;
  readonly onStayHere: () => void;
  readonly className?: string | undefined;
}

export function ReturnPositionPill({
  returnAnchor,
  currentProgress,
  onReturn,
  onStayHere,
  className,
}: ReturnPositionPillProps) {
  const isCloudSync = returnAnchor.source === "cloud-sync";
  const targetLabel = formatReturnAnchorLabel(returnAnchor);
  const deltaText =
    typeof currentProgress === "number"
      ? formatReturnDelta(currentProgress, returnAnchor.progress)
      : "";
  const returnButtonLabel = isCloudSync ? `Go to synced ${targetLabel}` : `Back to ${targetLabel}`;
  const returnButtonTitle = isCloudSync
    ? `Move to synced cloud position (${targetLabel})`
    : `Return to ${targetLabel}`;
  const stayHereTitle = isCloudSync
    ? "Stay here and update your synced cloud progress"
    : "Stay here and make this your new reading position";

  return (
    <section
      data-slot="return-position-pill"
      data-source={returnAnchor.source}
      aria-label={isCloudSync ? "Synced reading position available" : "Temporary reading position"}
      className={cn(
        "flex items-center justify-center gap-1.5 border-t border-[var(--reader-border)] bg-[var(--reader-canvas)]/94 px-3 py-1 font-sans text-[0.75rem] backdrop-blur-md",
        className,
      )}
    >
      <div className="inline-flex max-w-full items-center gap-1 rounded-full border border-[var(--reader-border)] bg-[var(--reader-surface)]/90 px-1 py-0.5 shadow-xs">
        <button
          type="button"
          onClick={onReturn}
          title={returnButtonTitle}
          className="inline-flex max-w-[18rem] cursor-pointer items-center gap-1.5 rounded-full bg-[var(--reader-accent-soft)] px-2.5 py-0.5 font-medium text-[var(--reader-accent)] transition-colors hover:bg-[var(--reader-accent)] hover:text-[var(--reader-canvas)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--reader-accent)]"
        >
          {isCloudSync ? (
            <Cloud className="size-3 shrink-0" strokeWidth={2} aria-hidden="true" />
          ) : (
            <Undo2 className="size-3 shrink-0" strokeWidth={2} aria-hidden="true" />
          )}
          <span className="truncate">{returnButtonLabel}</span>
        </button>

        {deltaText ? (
          <span className="hidden px-1 text-[0.6875rem] tabular-nums text-[var(--reader-muted)] sm:inline">
            {deltaText}
          </span>
        ) : null}

        <button
          type="button"
          onClick={onStayHere}
          title={stayHereTitle}
          aria-label={isCloudSync ? "Stay here and update cloud progress" : "Stay here"}
          className="shrink-0 cursor-pointer rounded-full px-2.5 py-0.5 font-medium text-[var(--reader-muted)] transition-colors hover:bg-[var(--reader-canvas)] hover:text-[var(--reader-ink)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--reader-accent)]"
        >
          Stay here
        </button>
      </div>
    </section>
  );
}

export interface CloudSyncConflictBannerProps {
  readonly conflict: CloudProgressConflict;
  readonly onMoveToSynced: () => void;
  readonly onStayHere: () => void;
  readonly className?: string | undefined;
}

export function CloudSyncConflictBanner({
  conflict,
  onMoveToSynced,
  onStayHere,
  className,
}: CloudSyncConflictBannerProps) {
  const cloudLabel = formatReturnAnchorLabel(conflict.cloud);
  const deltaText = formatReturnDelta(conflict.cloud.progress, conflict.local.progress);

  return (
    <section
      data-slot="cloud-sync-conflict-banner"
      aria-label="Cloud sync conflict"
      className={cn(
        "flex flex-wrap items-center justify-center gap-2 border-t border-[var(--reader-border)] bg-[var(--reader-canvas)]/95 px-3 py-1.5 font-sans text-[0.75rem] text-[var(--reader-ink)] backdrop-blur-md",
        className,
      )}
    >
      <div className="flex items-center gap-1.5 text-[var(--reader-muted)]">
        <Cloud
          className="size-3.5 shrink-0 text-[var(--reader-accent)]"
          strokeWidth={2}
          aria-hidden="true"
        />
        <span>
          Synced position is at{" "}
          <strong className="font-medium text-[var(--reader-ink)]">{cloudLabel}</strong>
          {deltaText ? <span className="tabular-nums"> ({deltaText})</span> : null}
        </span>
      </div>

      <div className="inline-flex items-center gap-1.5">
        <button
          type="button"
          onClick={onMoveToSynced}
          className="cursor-pointer rounded-full bg-[var(--reader-accent-soft)] px-2.5 py-0.5 font-medium text-[var(--reader-accent)] transition-colors hover:bg-[var(--reader-accent)] hover:text-[var(--reader-canvas)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--reader-accent)]"
        >
          Move to synced
        </button>
        <button
          type="button"
          onClick={onStayHere}
          title="Keep your current position and remind me later"
          className="cursor-pointer rounded-full border border-[var(--reader-border)] bg-[var(--reader-surface)] px-2.5 py-0.5 font-medium text-[var(--reader-muted)] transition-colors hover:text-[var(--reader-ink)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--reader-accent)]"
        >
          Stay here
        </button>
      </div>
    </section>
  );
}
