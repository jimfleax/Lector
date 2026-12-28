import type { EvictionReason, OfflineBinaryStatus, StorageQuotaInfo } from "@lector/platform-web";
import { Badge, type BadgeProps } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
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
  if (bytes === null || !Number.isFinite(bytes)) return "Unknown";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function statusBadgeLabel(status: OfflineBinaryStatus): string {
  switch (status) {
    case "downloaded":
      return "Cached";
    case "evicted":
      return "Evicted";
    case "missing":
      return "Re-select needed";
    case "downloading":
      return "Downloading";
    case "partial":
      return "Partial";
    case "failed":
      return "Failed";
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
      return "Inactive";
    case "quota":
      return "Storage full";
    case "browser":
      return "Cleared by browser";
    case "manual":
      return "Cleared manually";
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

  const persistedLabel =
    persisted === true
      ? "Persistent storage enabled"
      : persisted === "unsupported"
        ? "Persistent storage unsupported"
        : "Not persistent";

  const persistedVariant: BadgeProps["variant"] =
    persisted === true ? "success" : persisted === "unsupported" ? "neutral" : "warning";

  const usagePercent =
    quota?.supported && quota.quota && quota.quota > 0 && quota.usage !== null
      ? Math.min(100, Math.max(0, Math.round((quota.usage / quota.quota) * 100)))
      : null;

  return (
    <section
      aria-label="Offline storage"
      className="rounded-[20px] bg-[var(--surface-soft)] p-5 font-sans text-[var(--foreground)] sm:p-6"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 font-display text-[1.5rem] leading-tight font-medium text-[var(--foreground)]">
          Offline storage
        </h2>
        <Badge variant={persistedVariant}>{persistedLabel}</Badge>
      </div>

      <div className="mb-4 flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[0.875rem]">
          <span className="text-[var(--foreground)] tabular-nums">
            Quota:{" "}
            {quota?.supported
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
          <div
            role="progressbar"
            aria-label="Storage quota used"
            aria-valuenow={usagePercent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2 w-full overflow-hidden rounded-full bg-[var(--dot-inactive)]"
          >
            <div
              className={cn(
                "h-full rounded-full transition-[width] duration-300",
                quota?.lowStorage ? "bg-[var(--warning)]" : "bg-[var(--ns-accent)]",
              )}
              style={{ width: `${usagePercent}%` }}
            />
          </div>
        )}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={onRequestPersist}
          className="bg-[var(--background)] hover:bg-[var(--surface-hover)]"
        >
          Request persistent storage
        </Button>
        {onRunCleanup && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={onRunCleanup}
            className="bg-[var(--background)] hover:bg-[var(--surface-hover)]"
          >
            Clean up now
          </Button>
        )}
      </div>

      <p className="m-0 text-[0.8125rem] leading-relaxed text-[var(--muted-foreground)]">
        {retentionDays !== undefined
          ? `Currently reading books stay pinned on this device. Other backed-up books are cleaned up when storage runs low or after ${retentionDays} days unopened. `
          : ""}
        Clearing a cached file removes only the local book binary; your notes, vocabulary, and
        reading progress stay safe.
      </p>

      <Separator className="my-5" />

      {entries.length === 0 ? (
        <p className="m-0 text-[0.875rem] text-[var(--muted-foreground)]">
          No cached book files yet.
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
                className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] px-3 py-3 transition-colors hover:bg-[var(--surface-hover)]"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <strong className="font-display text-[1.0625rem] font-medium text-[var(--foreground)]">
                    {entry.title}
                  </strong>
                  <Badge variant={statusBadgeVariant(entry.status)}>
                    {statusBadgeLabel(entry.status)}
                  </Badge>
                  {entry.pinned && entry.status === "downloaded" && (
                    <Badge variant="accent">Pinned (reading)</Badge>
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
                        "inline-flex h-8 cursor-pointer items-center justify-center rounded-[12px] bg-[var(--background)] px-3 font-sans text-[0.8125rem] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--ns-accent)]",
                        busy && "pointer-events-none opacity-50",
                      )}
                    >
                      Re-select file
                      <input
                        type="file"
                        accept=".epub,.pdf,.txt,.html,.htm"
                        disabled={busy}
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
                    onClick={() => onClearCachedFile(entry.publicId)}
                    className="text-[var(--muted-foreground)] hover:text-[var(--destructive)]"
                  >
                    Clear cached file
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
