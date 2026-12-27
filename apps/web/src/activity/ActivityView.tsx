import { READING_ESTIMATION_METHOD } from "@lector/domain";
import type { ActivityApiClient } from "./api.js";
import { type UseActivityResult, useActivity } from "./useActivity.js";

export interface ActivityViewProps {
  readonly api: ActivityApiClient;
  readonly autoLoad?: boolean;
  /** Optional externally-managed hook result for tests or custom shells. */
  readonly activity?: UseActivityResult;
}

export function formatDurationMs(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m`;
  }
  return `${seconds}s`;
}

function formatPercent(ratio: number): string {
  return `${Math.round(Math.max(0, ratio) * 100)}%`;
}

export function ActivityView(props: ActivityViewProps) {
  const { api, autoLoad = false, activity: externalActivity } = props;
  const internalActivity = useActivity(api, {
    autoLoad: externalActivity ? false : autoLoad,
  });
  const activity = externalActivity ?? internalActivity;
  const { summary, sessions, loading, errorMessage } = activity;

  const hasSessions = summary !== null && summary.totalSessions > 0;

  return (
    <section aria-label="Reading Activity">
      <header>
        <h2>Reading Activity</h2>
        <button type="button" disabled={loading} onClick={() => void activity.refresh()}>
          Refresh
        </button>
      </header>

      <p>
        Estimated using <code>{READING_ESTIMATION_METHOD}</code>: only real reader events are
        counted, idle gaps are capped, and hidden tabs or open idle tabs with zero events record
        zero active time.
      </p>

      {errorMessage !== null && <div role="alert">{errorMessage}</div>}

      {loading ? (
        <p>Loading activity…</p>
      ) : !hasSessions ? (
        <p>No active reading sessions recorded yet.</p>
      ) : (
        <>
          <dl>
            <div>
              <dt>Total active reading time</dt>
              <dd>{formatDurationMs(summary.totalDurationMs)}</dd>
            </div>
            <div>
              <dt>Active days</dt>
              <dd>{summary.activeDays}</dd>
            </div>
            <div>
              <dt>Current streak</dt>
              <dd>{summary.currentStreakDays} days</dd>
            </div>
            <div>
              <dt>Sessions</dt>
              <dd>{summary.totalSessions}</dd>
            </div>
            <div>
              <dt>Pages read</dt>
              <dd>{summary.totalPagesRead}</dd>
            </div>
          </dl>

          {summary.dailyBuckets.length > 0 && (
            <section aria-label="Daily activity">
              <h3>Daily Activity</h3>
              <table>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Active Time</th>
                    <th scope="col">Sessions</th>
                    <th scope="col">Pages</th>
                    <th scope="col">Progress</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.dailyBuckets.map((bucket) => (
                    <tr key={bucket.date}>
                      <td>{bucket.date}</td>
                      <td>{formatDurationMs(bucket.durationMs)}</td>
                      <td>{bucket.sessionCount}</td>
                      <td>{bucket.pagesRead}</td>
                      <td>{formatPercent(bucket.progressDelta)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {sessions.length > 0 && (
            <section aria-label="Recent sessions">
              <h3>Recent Sessions</h3>
              <ul>
                {sessions.map((session) => (
                  <li key={session.publicId}>
                    <strong>{session.bookId}</strong> — {session.startedAt} ·{" "}
                    {formatDurationMs(session.durationMs)} · {session.activeEventCount} events ·{" "}
                    {session.pagesRead ?? 0} pages · <code>{session.estimationMethod}</code> ·{" "}
                    {session.source}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </section>
  );
}
