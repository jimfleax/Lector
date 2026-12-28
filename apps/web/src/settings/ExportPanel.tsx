import type { ExportJob } from "@lector/contracts";

export interface ExportPanelProps {
  readonly jobs: readonly ExportJob[];
  readonly downloading?: boolean;
  readonly error?: string | null;
  readonly lastJobId?: string | undefined;
  readonly onDownload: () => void;
}

export function ExportPanel(props: ExportPanelProps) {
  const { jobs, downloading = false, error = null, lastJobId, onDownload } = props;

  return (
    <section aria-labelledby="export-panel-heading">
      <h3 id="export-panel-heading">Data export</h3>
      <p>
        Includes JSON metadata, CSV reading stats, and Markdown/HTML notes. Original commercial book
        files are excluded by default.
      </p>

      <button type="button" disabled={downloading} onClick={onDownload}>
        {downloading ? "Preparing export..." : "Download data export (ZIP)"}
      </button>

      {lastJobId && <p>Latest export job ID: {lastJobId}</p>}
      {error && <p role="alert">{error}</p>}

      <h4>Past exports</h4>
      {jobs.length === 0 ? (
        <p>No exports yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>State</th>
              <th>Created</th>
              <th>Size (bytes)</th>
            </tr>
          </thead>
          <tbody>
            {jobs.map((job) => (
              <tr key={job.publicId}>
                <td>{job.state}</td>
                <td>{job.createdAt}</td>
                <td>{job.byteSize ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
