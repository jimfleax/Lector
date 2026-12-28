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

export function ExportPanel(props: ExportPanelProps) {
  const { jobs, downloading = false, error = null, lastJobId, onDownload } = props;

  return (
    <section
      aria-labelledby="export-panel-heading"
      className="flex flex-col gap-5 rounded-[20px] bg-[var(--surface-soft)] p-6 sm:p-8"
    >
      <div className="flex flex-col gap-1.5">
        <h3
          id="export-panel-heading"
          className="m-0 font-display text-[1.5rem] font-normal leading-snug text-[var(--foreground)]"
        >
          Data export
        </h3>
        <p className="m-0 max-w-[65ch] font-sans text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]">
          Includes JSON metadata, CSV reading stats, and Markdown/HTML notes. Original commercial
          book files are excluded by default.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <Button variant="secondary" disabled={downloading} onClick={onDownload}>
          {downloading ? "Preparing export..." : "Download data export (ZIP)"}
        </Button>
        {lastJobId && (
          <p className="m-0 font-sans text-[0.8125rem] tabular-nums text-[var(--muted-foreground)]">
            Latest export job ID: <span className="text-[var(--foreground)]">{lastJobId}</span>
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
          Past exports
        </h4>
        {jobs.length === 0 ? (
          <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
            No exports yet.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-[14px] bg-[var(--background)]/70">
            <table className="w-full border-collapse text-left font-sans text-[0.875rem] tabular-nums">
              <thead>
                <tr className="border-b border-[var(--border)] text-[0.75rem] font-medium text-[var(--muted-foreground)]">
                  <th className="px-4 py-3 font-medium">State</th>
                  <th className="px-4 py-3 font-medium">Created</th>
                  <th className="px-4 py-3 text-right font-medium">Size (bytes)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {jobs.map((job) => (
                  <tr
                    key={job.publicId}
                    className="transition-colors hover:bg-[var(--surface-hover)]/60"
                  >
                    <td className="px-4 py-3">
                      <Badge variant={getExportStateVariant(job.state)}>{job.state}</Badge>
                    </td>
                    <td className="px-4 py-3 text-[var(--foreground)]">{job.createdAt}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-[var(--muted-foreground)]">
                      {job.byteSize ?? "—"}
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
