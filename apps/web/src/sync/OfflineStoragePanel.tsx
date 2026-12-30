import type { EvictionReason, OfflineBinaryStatus, StorageQuotaInfo } from "@lector/platform-web";
import { Copy, Eraser, HardDrive, Trash2, Upload } from "lucide-react";
import { useRef } from "react";
import { Badge, type BadgeProps } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import {
  type ContextMenuItemDef,
  copyTextToClipboard,
  shouldAllowNativeContextMenu,
  useContextMenu,
} from "../components/ui/context-menu.js";
import { Progress } from "../components/ui/progress.js";
import { Separator } from "../components/ui/separator.js";
import { cn } from "../lib/utils.js";

export interface OfflineStorageEntry {
  readonly publicId: string;
  readonly title: string;
  readonly status: OfflineBinaryStatus;
  readonly sizeBytes?: number | undefined;
  readonly updatedAt: string;
  readonly lastOpenedAt?: string | undefined;
  readonly evictionReason?: EvictionReason | undefined;
  readonly pinned?: boolean | undefined;
}

export interface OfflineStoragePanelProps {
  readonly quota: StorageQuotaInfo | null;
  readonly persisted: boolean | "unsupported" | null;
  readonly entries: readonly OfflineStorageEntry[];
  readonly busy?: boolean;
  readonly retentionDays?: 3 | 7 | 14 | 30;
  readonly onRunCleanup?: () => void;
  readonly onRequestPersist: () => void;
  readonly onClearCachedFile: (publicId: string) => void;
  readonly onReselectFile: (publicId: string, file: File) => void;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return "Unknown";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB", "TB"] as const;
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(1)} ${units[unitIndex]}`;
}

function statusBadgeLabel(status: OfflineBinaryStatus): string {
  switch (status) {
    case "downloaded":
      return "Saved";
    case "evicted":
      return "Removed";
    case "missing":
      return "File needed";
    case "downloading":
      return "Downloading";
    case "partial":
      return "Incomplete";
    case "failed":
      return "Couldn't save";
  }
}

function statusBadgeVariant(status: OfflineBinaryStatus): BadgeProps["variant"] {
  switch (status) {
    case "downloaded":
      return "success";
    case "downloading":
      return "accent";
    case "evicted":
    case "missing":
    case "partial":
      return "warning";
    case "failed":
      return "destructive";
  }
}

function evictionReasonLabel(reason: EvictionReason | undefined): string | null {
  switch (reason) {
    case "age":
      return "Not opened recently";
    case "quota":
      return "Device space full";
    case "browser":
      return "Cleared by browser";
    case "manual":
      return "Removed by you";
    default:
      return null;
  }
}

export function OfflineStoragePanel(props: OfflineStoragePanelProps) {
  const {
    quota,
    persisted,
    entries,
    busy = false,
    retentionDays,
    onRunCleanup,
    onRequestPersist,
    onClearCachedFile,
    onReselectFile,
  } = props;

  const { openContextMenu } = useContextMenu();
  const fileInputRefs = useRef<Map<string, HTMLInputElement | null>>(new Map());

  const persistedLabel =
    persisted === null
      ? "Checking…"
      : persisted === true
        ? "Protected from auto-cleanup"
        : persisted === "unsupported"
          ? "Not supported on this browser"
          : "Browser may clear when low on space";

  const persistedVariant: BadgeProps["variant"] =
    persisted === null
      ? "neutral"
      : persisted === true
        ? "success"
        : persisted === "unsupported"
          ? "neutral"
          : "warning";

  const usagePercent =
    quota?.supported && quota.quota && quota.quota > 0 && quota.usage !== null
      ? Math.min(100, Math.max(0, Math.round((quota.usage / quota.quota) * 100)))
      : null;

  const panelMenuItems: ContextMenuItemDef[] = [
    ...(persisted !== "unsupported"
      ? [
          {
            kind: "action" as const,
            id: "offline-request-persist",
            label: "Keep files saved offline",
            icon: <HardDrive className="size-4" strokeWidth={1.9} />,
            disabled: busy,
            onSelect: onRequestPersist,
          },
        ]
      : []),
    ...(onRunCleanup
      ? [
          {
            kind: "action" as const,
            id: "offline-run-cleanup",
            label: "Clean up now",
            icon: <Eraser className="size-4" strokeWidth={1.9} />,
            disabled: busy,
            onSelect: onRunCleanup,
          },
        ]
      : []),
  ];

  return (
    <section
      aria-label="Offline storage"
      onContextMenu={(event) => {
        if (panelMenuItems.length === 0 || shouldAllowNativeContextMenu(event.target)) {
          return;
        }
        openContextMenu(event, { items: panelMenuItems, label: "Offline storage" });
      }}
      className="rounded-[16px] bg-[var(--surface-soft)] p-4 font-sans text-[var(--foreground)] sm:rounded-[20px] sm:p-6"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 font-display text-[1.25rem] leading-tight font-medium text-[var(--foreground)] sm:text-[1.5rem]">
          Offline storage
        </h2>
        <Badge variant={persistedVariant}>{persistedLabel}</Badge>
      </div>

      <div className="mb-4 flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[0.875rem]">
          <span
            data-selectable="true"
            className="select-text text-[var(--foreground)] tabular-nums"
          >
            Space used:{" "}
            {quota === null
              ? "Checking…"
              : quota.supported
                ? `${formatBytes(quota.usage)} / ${formatBytes(quota.quota)}`
                : "Unavailable"}
          </span>
          <div className="flex items-center gap-2">
            {usagePercent !== null && (
              <span className="text-[0.8125rem] text-[var(--muted-foreground)] tabular-nums">
                {usagePercent}%
              </span>
            )}
            {quota?.lowStorage && <Badge variant="destructive">Low storage</Badge>}
          </div>
        </div>

        {usagePercent !== null && (
          <Progress
            aria-label="Offline space used"
            value={usagePercent}
            max={100}
            indicatorClassName={quota?.lowStorage ? "bg-[var(--warning)]" : "bg-[var(--ns-accent)]"}
          />
        )}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={onRequestPersist}
          className="bg-[var(--background)] hover:bg-[var(--surface-hover)] pointer-coarse:min-h-10"
        >
          Keep files saved offline
        </Button>
        {onRunCleanup && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={onRunCleanup}
            className="bg-[var(--background)] hover:bg-[var(--surface-hover)] pointer-coarse:min-h-10"
          >
            Clean up now
          </Button>
        )}
      </div>

      <p
        data-selectable="true"
        className="select-text m-0 text-[0.8125rem] leading-relaxed text-[var(--muted-foreground)]"
      >
        {retentionDays !== undefined
          ? `Books you're currently reading stay saved on this device. Other books backed up to Google Drive are removed automatically when space runs low or after ${retentionDays} days unopened. `
          : ""}
        Removing a book only clears the copy on this device — your notes, saved words, and reading
        progress stay safe.
      </p>

      <Separator className="my-5" />

      {entries.length === 0 ? (
        <p className="m-0 text-[0.875rem] text-[var(--muted-foreground)]">
          No books saved for offline reading yet.
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {entries.map((entry) => {
            const needsReselect =
              entry.status === "evicted" || entry.status === "missing" || entry.status === "failed";
            const reasonLabel =
              entry.status === "evicted" || entry.status === "missing"
                ? evictionReasonLabel(entry.evictionReason)
                : null;
            return (
              <li
                key={entry.publicId}
                onContextMenu={(event) => {
                  if (shouldAllowNativeContextMenu(event.target)) {
                    return;
                  }
                  const rowItems: ContextMenuItemDef[] = [
                    ...(needsReselect
                      ? [
                          {
                            kind: "action" as const,
                            id: `offline-reselect-${entry.publicId}`,
                            label: "Choose file again",
                            icon: <Upload className="size-4" strokeWidth={1.9} />,
                            disabled: busy,
                            onSelect: () => {
                              fileInputRefs.current.get(entry.publicId)?.click();
                            },
                          },
                        ]
                      : []),
                    {
                      kind: "action",
                      id: `offline-copy-id-${entry.publicId}`,
                      label: "Copy book ID",
                      icon: <Copy className="size-4" strokeWidth={1.9} />,
                      onSelect: () => {
                        void copyTextToClipboard(entry.publicId);
                      },
                    },
                    {
                      kind: "separator",
                      id: `offline-sep-${entry.publicId}`,
                    },
                    {
                      kind: "action",
                      id: `offline-clear-${entry.publicId}`,
                      label: "Remove from device",
                      icon: <Trash2 className="size-4" strokeWidth={1.9} />,
                      destructive: true,
                      disabled: busy,
                      onSelect: () => onClearCachedFile(entry.publicId),
                    },
                  ];
                  openContextMenu(event, { items: rowItems, label: entry.title });
                }}
                className="flex flex-wrap items-center justify-between gap-2.5 rounded-[12px] px-2 py-2.5 transition-colors hover:bg-[var(--surface-hover)] sm:gap-3 sm:rounded-[14px] sm:px-3 sm:py-3"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <strong
                    data-selectable="true"
                    className="select-text font-display text-[1.0625rem] font-medium text-[var(--foreground)]"
                  >
                    {entry.title}
                  </strong>
                  <Badge variant={statusBadgeVariant(entry.status)}>
                    {statusBadgeLabel(entry.status)}
                  </Badge>
                  {entry.pinned && entry.status === "downloaded" && (
                    <Badge variant="accent">Kept (reading)</Badge>
                  )}
                  {reasonLabel && <Badge variant="neutral">{reasonLabel}</Badge>}
                  {entry.sizeBytes !== undefined && (
                    <span className="text-[0.8125rem] text-[var(--muted-foreground)] tabular-nums">
                      · {formatBytes(entry.sizeBytes)}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {needsReselect && (
                    <label
                      className={cn(
                        "inline-flex h-8 cursor-pointer items-center justify-center rounded-[12px] bg-[var(--background)] px-3 font-sans text-[0.8125rem] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] pointer-coarse:min-h-10 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--ns-accent)]",
                        busy && "pointer-events-none opacity-50",
                      )}
                    >
                      Choose file again
                      <input
                        ref={(el) => {
                          if (el) {
                            fileInputRefs.current.set(entry.publicId, el);
                          } else {
                            fileInputRefs.current.delete(entry.publicId);
                          }
                        }}
                        type="file"
                        accept=".epub,.pdf,.txt,.html,.htm"
                        disabled={busy}
                        aria-label={`Choose file again for ${entry.title}`}
                        className="sr-only"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          if (file) {
                            onReselectFile(entry.publicId, file);
                          }
                        }}
                      />
                    </label>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    aria-label={`Remove ${entry.title} from device`}
                    onClick={() => onClearCachedFile(entry.publicId)}
                    className="text-[var(--muted-foreground)] hover:text-[var(--destructive)] pointer-coarse:min-h-10"
                  >
                    Remove from device
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
