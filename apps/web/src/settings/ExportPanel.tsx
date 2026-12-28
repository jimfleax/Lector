import type { ExportJob } from "@lector/contracts";
import { Badge } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";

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
    return `${bytes} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  return `${(kb / 1024).toFixed(1)} MB`;
}

function formatExportDate(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) {
    return iso;
  }
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function ExportPanel(props: ExportPanelProps) {
  const { jobs, downloading = false, error = null, lastJobId, onDownload } = props;

  return (
    <section
      aria-labelledby="export-panel-heading"
      className="flex h-full flex-col gap-5 rounded-[20px] bg-[var(--surface-soft)] p-6 sm:p-8"
    >
      <div className="flex flex-col gap-1.5">
        <h3
          id="export-panel-heading"
          className="m-0 font-display text-[1.5rem] font-normal leading-snug text-[var(--foreground)]"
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

      {error && (
        <p
          role="alert"
          className="m-0 rounded-[12px] bg-[var(--destructive-soft)] px-4 py-3 font-sans text-[0.875rem] text-[var(--destructive)]"
        >
          {error}
        </p>
      )}

      <div className="flex flex-col gap-3 pt-2">
        <h4 className="m-0 font-sans text-[0.75rem] font-medium uppercase tracking-[0.06em] text-[var(--muted-foreground)]">
          Previous downloads
        </h4>
        {jobs.length === 0 ? (
          <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
            You haven&apos;t downloaded a copy of your data yet.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-[14px] bg-[var(--background)]/70">
            <table className="w-full border-collapse text-left font-sans text-[0.875rem] tabular-nums">
              <thead>
                <tr className="border-b border-[var(--border)] text-[0.75rem] font-medium text-[var(--muted-foreground)]">
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 text-right font-medium">Size</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {jobs.map((job) => (
                  <tr
                    key={job.publicId}
                    className="transition-colors hover:bg-[var(--surface-hover)]/60"
                  >
                    <td className="px-4 py-3">
                      <Badge variant={getExportStateVariant(job.state)}>
                        {getExportStateLabel(job.state)}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-[var(--foreground)]">
                      {formatExportDate(job.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-[var(--muted-foreground)]">
                      {formatBytes(job.byteSize)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
