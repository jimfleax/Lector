import { Copy, RefreshCw } from "lucide-react";
import {
  type ContextMenuItemDef,
  copyTextToClipboard,
  useContextMenu,
} from "@/components/ui/context-menu.js";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover.js";
import { type SyncUiStatus, deriveSyncStatusLabel } from "@/sync/useSync.js";

export interface SyncStatusChipProps {
  readonly status: SyncUiStatus;
  readonly pendingCount: number;
  readonly conflictCount: number;
  readonly lastSyncAt: string | null;
  readonly errorMessage: string | null;
  readonly onSyncNow: () => void;
}

function getStatusDotColor(status: SyncUiStatus, conflictCount: number): string {
  if (conflictCount > 0) {
    return "#d97706";
  }
  switch (status) {
    case "syncing":
      return "var(--ns-accent)";
    case "offline":
      return "#64748b";
    case "error":
      return "#dc2626";
    case "auth_expired":
    case "conflicts":
      return "#d97706";
    default:
      return "#16a34a";
  }
}

export function SyncStatusChip({
  status,
  pendingCount,
  conflictCount,
  lastSyncAt,
  errorMessage,
  onSyncNow,
}: SyncStatusChipProps) {
  const label = deriveSyncStatusLabel(status);
  const syncing = status === "syncing";
  const dotColor = getStatusDotColor(status, conflictCount);
  const { openContextMenu } = useContextMenu();

  const statusSummary = lastSyncAt ? `${label} — Last synced: ${lastSyncAt}` : label;

  const handleContextMenu = (event: React.MouseEvent) => {
    const items: ContextMenuItemDef[] = [
      {
        kind: "action",
        id: "sync-now",
        label: "Sync now",
        icon: <RefreshCw className="size-4" strokeWidth={1.75} />,
        disabled: syncing,
        onSelect: onSyncNow,
      },
      {
        kind: "action",
        id: "sync-copy-status",
        label: "Copy status",
        icon: <Copy className="size-4" strokeWidth={1.75} />,
        onSelect: () => {
          void copyTextToClipboard(statusSummary);
        },
      },
    ];
    if (errorMessage) {
      items.push({
        kind: "action",
        id: "sync-copy-error",
        label: "Copy error",
        icon: <Copy className="size-4" strokeWidth={1.75} />,
        onSelect: () => {
          void copyTextToClipboard(errorMessage);
        },
      });
    }
    openContextMenu(event, { items, label: "Sync status" });
  };

  return (
    <section
      aria-label="Sync status"
      aria-live="polite"
      className="mt-2"
      onContextMenu={handleContextMenu}
    >
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            data-status={status}
            className="flex w-full cursor-pointer appearance-none items-center justify-between rounded-[10px] border-0 bg-transparent px-2.5 py-2 pointer-coarse:min-h-10 text-left font-sans text-[0.8rem] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
          >
            <span className="flex items-center gap-2 min-w-0">
              <span
                aria-hidden="true"
                className="size-[7px] shrink-0 rounded-full"
                style={{ backgroundColor: dotColor }}
              />
              <span className="truncate">{label}</span>
            </span>
            {(pendingCount > 0 || conflictCount > 0) && (
              <span className="ml-2 shrink-0 text-[0.72rem] tabular-nums text-[var(--foreground)]">
                {conflictCount > 0 ? `${conflictCount}!` : pendingCount}
              </span>
            )}
          </button>
        </PopoverTrigger>
        <PopoverContent side="top" align="start" className="w-64 max-w-[calc(100vw-1.5rem)] sm:max-w-[calc(100vw-2rem)]">
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-[0.84rem] font-medium text-[var(--foreground)]">
                <span
                  aria-hidden="true"
                  className="size-2 rounded-full"
                  style={{ backgroundColor: dotColor }}
                />
                {label}
              </span>
              <button
                type="button"
                disabled={syncing}
                onClick={onSyncNow}
                className="inline-flex cursor-pointer appearance-none items-center gap-1.5 rounded-[8px] border-0 bg-[var(--surface-soft)] px-2.5 py-1.5 pointer-coarse:min-h-10 font-sans text-[0.78rem] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-55 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
              >
                <RefreshCw className={syncing ? "size-3 animate-spin" : "size-3"} strokeWidth={2} />
                {syncing ? "Syncing…" : "Sync now"}
              </button>
            </div>

            <div className="flex flex-col gap-1 text-[0.76rem] text-[var(--muted-foreground)]">
              {pendingCount > 0 && (
                <span>
                  {pendingCount} {pendingCount === 1 ? "change" : "changes"} waiting to sync
                </span>
              )}
              {conflictCount > 0 && (
                <span>
                  {conflictCount} {conflictCount === 1 ? "item needs" : "items need"} your choice
                </span>
              )}
              {lastSyncAt ? (
                <span className="select-text">Last synced: {lastSyncAt}</span>
              ) : (
                <span>Hasn&apos;t synced yet since you opened Lector.</span>
              )}
            </div>

            {errorMessage && (
              <p
                role="alert"
                className="m-0 select-text text-[0.76rem] text-[#b91c1c] dark:text-[#fca5a5]"
              >
                {errorMessage}
              </p>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </section>
  );
}
