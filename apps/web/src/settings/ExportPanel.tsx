import type { ExportJob } from "@lector/contracts";
import { Copy, Download } from "lucide-react";
import { Badge } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";
import {
  type ContextMenuItemDef,
  copyTextToClipboard,
  shouldAllowNativeContextMenu,
  useContextMenu,
} from "@/components/ui/context-menu.js";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table.js";
import { SettingsAlert, SettingsCard } from "./SettingsPrimitives.js";

export interface ExportPanelProps {
  readonly jobs: readonly ExportJob[];
  readonly downloading?: boolean;
  readonly error?: string | null;
  readonly lastJobId?: string | undefined;
  readonly onDownload: () => void;
}

function getExportStateVariant(state: string): "success" | "destructive" | "warning" | "neutral" {
  if (state === "completed") return "success";
  if (state === "failed") return "destructive";
  if (state === "processing" || state === "queued") return "warning";
  return "neutral";
}

function getExportStateLabel(state: string): string {
  if (state === "completed") return "Ready";
  if (state === "failed") return "Failed";
  if (state === "processing" || state === "queued") return "Preparing";
  return state;
}

function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return "—";
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  const units = ["KB", "MB", "GB", "TB"] as const;
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(1)} ${units[unitIndex]}`;
}

function formatExportDate(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) {
    return iso;
  }
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function ExportPanel(props: ExportPanelProps) {
  const { jobs, downloading = false, error = null, lastJobId, onDownload } = props;
  const { openContextMenu } = useContextMenu();

  const menuItems: ContextMenuItemDef[] = [
    {
      kind: "action",
      id: "export-download-zip",
      label: "Download my data (ZIP)",
      icon: <Download className="size-4" strokeWidth={1.9} />,
      disabled: downloading,
      onSelect: onDownload,
    },
    ...(lastJobId
      ? [
          {
            kind: "action" as const,
            id: "export-copy-last-job-id",
            label: "Copy download ID",
            icon: <Copy className="size-4" strokeWidth={1.9} />,
            onSelect: () => {
              void copyTextToClipboard(lastJobId);
            },
          },
        ]
      : []),
  ];

  return (
    <SettingsCard
      headingId="export-panel-heading"
      onContextMenu={(event) => {
        if (shouldAllowNativeContextMenu(event.target)) {
          return;
        }
        openContextMenu(event, { items: menuItems, label: "Download your data" });
      }}
    >
      <div className="flex flex-col gap-1.5">
        <h3
          id="export-panel-heading"
          className="m-0 font-display text-[1.25rem] font-normal leading-snug text-[var(--foreground)] sm:text-[1.5rem]"
        >
          Download your data
        </h3>
        <p className="m-0 max-w-[65ch] font-sans text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]">
          Get a single folder (ZIP file) with your book list, reading stats, highlights, notes, and
          saved vocabulary. Your actual book files are not included.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <Button variant="secondary" disabled={downloading} onClick={onDownload}>
          {downloading ? "Preparing your download…" : "Download my data"}
        </Button>
        {lastJobId && (
          <p className="m-0 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
            Your latest download is ready.
          </p>
        )}
      </div>

      {error && <SettingsAlert message={error} />}

      <div className="flex flex-col gap-3 pt-2">
        <h4 className="m-0 font-sans text-[0.75rem] font-medium uppercase tracking-[0.06em] text-[var(--muted-foreground)]">
          Previous downloads
        </h4>
        {jobs.length === 0 ? (
          <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
            You haven&apos;t downloaded a copy of your data yet.
          </p>
        ) : (
          <div className="rounded-[14px] bg-[var(--background)]/70">
            <Table className="text-left tabular-nums">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="px-2.5 py-2.5 sm:px-4 sm:py-3">Status</TableHead>
                  <TableHead className="px-2.5 py-2.5 sm:px-4 sm:py-3">Date</TableHead>
                  <TableHead className="px-2.5 py-2.5 text-right sm:px-4 sm:py-3">Size</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {jobs.map((job) => (
                  <TableRow key={job.publicId} className="hover:bg-[var(--surface-hover)]/60">
                    <TableCell className="px-2.5 py-2.5 sm:px-4 sm:py-3">
                      <Badge variant={getExportStateVariant(job.state)}>
                        {getExportStateLabel(job.state)}
                      </Badge>
                    </TableCell>
                    <TableCell
                      data-selectable="true"
                      className="select-text px-2.5 py-2.5 sm:px-4 sm:py-3"
                    >
                      {formatExportDate(job.createdAt)}
                    </TableCell>
                    <TableCell className="px-2.5 py-2.5 text-right tabular-nums text-[var(--muted-foreground)] sm:px-4 sm:py-3">
                      {formatBytes(job.byteSize)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </SettingsCard>
  );
}
