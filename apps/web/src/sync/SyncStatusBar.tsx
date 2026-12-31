import { Copy, RefreshCw } from "lucide-react";
import { Badge, type BadgeProps } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import {
  type ContextMenuItemDef,
  shouldAllowNativeContextMenu,
  useContextMenu,
} from "../components/ui/context-menu.js";
import { cn } from "../lib/utils.js";
import { type SyncUiStatus, deriveSyncStatusLabel } from "./useSync.js";
import { copyTextToClipboard } from "../lib/clipboard.js";

export interface SyncStatusBarProps {
  readonly status: SyncUiStatus;
  readonly pendingCount: number;
  readonly conflictCount: number;
  readonly lastSyncAt: string | null;
  readonly errorMessage: string | null;
  readonly onSyncNow: () => void;
}

function statusBadgeVariant(status: SyncUiStatus): BadgeProps["variant"] {
  switch (status) {
    case "idle":
      return "success";
    case "syncing":
      return "accent";
    case "offline":
      return "neutral";
    case "auth_expired":
    case "conflicts":
      return "warning";
    case "error":
      return "destructive";
  }
}

function formatLastSyncTime(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) {
    return iso;
  }
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function SyncStatusBar(props: SyncStatusBarProps) {
  const { status, pendingCount, conflictCount, lastSyncAt, errorMessage, onSyncNow } = props;
  const label = deriveSyncStatusLabel(status);
  const syncing = status === "syncing";
  const { openContextMenu } = useContextMenu();

  const menuItems: ContextMenuItemDef[] = [
    {
      kind: "action",
      id: "sync-now",
      label: "Sync now",
      icon: <RefreshCw className="size-4" strokeWidth={1.9} />,
      disabled: syncing,
      onSelect: onSyncNow,
    },
    ...(lastSyncAt
      ? [
          {
            kind: "action" as const,
            id: "sync-copy-last-time",
            label: "Copy last sync time",
            icon: <Copy className="size-4" strokeWidth={1.9} />,
            onSelect: () => {
              void copyTextToClipboard(lastSyncAt);
            },
          },
        ]
      : []),
    ...(errorMessage
      ? [
          {
            kind: "action" as const,
            id: "sync-copy-error",
            label: "Copy error",
            icon: <Copy className="size-4" strokeWidth={1.9} />,
            onSelect: () => {
              void copyTextToClipboard(errorMessage);
            },
          },
        ]
      : []),
  ];

  return (
    <section
      aria-label="Sync status"
      onContextMenu={(event) => {
        if (shouldAllowNativeContextMenu(event.target)) {
          return;
        }
        openContextMenu(event, { items: menuItems, label: "Sync status" });
      }}
      className="my-2.5 flex flex-wrap items-center justify-between gap-2.5 rounded-[14px] bg-[var(--surface-soft)] px-3 py-2.5 font-sans text-[var(--foreground)] sm:my-3 sm:gap-3 sm:px-4 sm:py-3"
    >
      <div aria-live="polite" className="flex flex-wrap items-center gap-2.5 text-[0.8125rem]">
        <Badge variant={statusBadgeVariant(status)} data-status={status}>
          {label}
        </Badge>

        {pendingCount > 0 && (
          <span className="font-medium text-[var(--foreground)] tabular-nums">
            {pendingCount} waiting to sync
          </span>
        )}
        {conflictCount > 0 && (
          <span className="font-medium text-[var(--warning)] tabular-nums">
            {conflictCount}{" "}
            {conflictCount === 1 ? "item needs your choice" : "items need your choice"}
          </span>
        )}
        {lastSyncAt && (
          <span
            data-selectable="true"
            title={lastSyncAt}
            className="select-text text-[var(--muted-foreground)] tabular-nums"
          >
            Last synced: {formatLastSyncTime(lastSyncAt)}
          </span>
        )}
      </div>

      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={syncing}
        onClick={onSyncNow}
        className="bg-[var(--background)] hover:bg-[var(--surface-hover)]"
      >
        <RefreshCw
          className={cn("size-3.5", syncing && "animate-spin motion-reduce:animate-none")}
          strokeWidth={1.75}
          aria-hidden="true"
        />
        {syncing ? "Syncing…" : "Sync now"}
      </Button>

      {errorMessage && (
        <p
          role="alert"
          data-selectable="true"
          className="select-text m-0 w-full rounded-[10px] bg-[var(--destructive-soft)] px-3 py-2 text-[0.8125rem] leading-snug text-[var(--destructive)]"
        >
          {errorMessage}
        </p>
      )}
    </section>
  );
}
