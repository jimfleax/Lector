import type { SyncConflict, SyncConflictResolution, SyncPayload } from "@lector/contracts";
import { useState } from "react";
import { extractConflictText } from "./useSync.js";

export interface ConflictResolutionPanelProps {
  readonly conflicts: readonly SyncConflict[];
  readonly busy: boolean;
  readonly onResolve: (
    conflictId: string,
    choice: SyncConflictResolution,
    expectedServerRevision: number,
    mergedPayload?: SyncPayload,
  ) => void;
}

function ConflictItem({
  conflict,
  busy,
  onResolve,
}: {
  readonly conflict: SyncConflict;
  readonly busy: boolean;
  readonly onResolve: ConflictResolutionPanelProps["onResolve"];
}) {
  const serverText = extractConflictText(conflict.serverSnapshot);
  const deviceText = extractConflictText(conflict.clientPayload);
  const [mergedText, setMergedText] = useState(deviceText);
  const mergeField = conflict.entityType === "vocabulary_entry" ? "definition" : "note";

  return (
    <article
      style={{
        border: "1px solid #d4d4d8",
        borderRadius: 6,
        padding: "0.75rem",
        marginBottom: "0.75rem",
      }}
    >
      <header style={{ marginBottom: "0.5rem" }}>
        <strong>
          {conflict.entityType.replace(/_/g, " ")} conflict (rev {conflict.serverRevision})
        </strong>
      </header>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: "0.75rem",
          marginBottom: "0.75rem",
        }}
      >
        <section
          aria-label="Server version"
          style={{ border: "1px solid #e4e4e7", padding: "0.5rem" }}
        >
          <h3 style={{ margin: "0 0 0.25rem", fontSize: "0.95rem" }}>Server version</h3>
          <pre style={{ margin: 0, whiteSpace: "pre-wrap", fontFamily: "inherit" }}>
            {serverText}
          </pre>
        </section>

        <section
          aria-label="This device"
          style={{ border: "1px solid #e4e4e7", padding: "0.5rem" }}
        >
          <h3 style={{ margin: "0 0 0.25rem", fontSize: "0.95rem" }}>This device</h3>
          <pre style={{ margin: 0, whiteSpace: "pre-wrap", fontFamily: "inherit" }}>
            {deviceText}
          </pre>
        </section>
      </div>

      <div style={{ marginBottom: "0.5rem" }}>
        <label
          htmlFor={`merge-${conflict.conflictId}`}
          style={{ display: "block", fontSize: "0.85rem", marginBottom: "0.25rem" }}
        >
          Merged text
        </label>
        <textarea
          id={`merge-${conflict.conflictId}`}
          rows={3}
          value={mergedText}
          disabled={busy}
          onChange={(event) => setMergedText(event.target.value)}
          style={{ width: "100%", boxSizing: "border-box" }}
        />
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
        <button
          type="button"
          disabled={busy}
          onClick={() => onResolve(conflict.conflictId, "keep_server", conflict.serverRevision)}
        >
          Keep server
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onResolve(conflict.conflictId, "keep_device", conflict.serverRevision)}
        >
          Keep this device
        </button>
        <button
          type="button"
          disabled={busy || mergedText.trim() === ""}
          onClick={() =>
            onResolve(conflict.conflictId, "manual_merge", conflict.serverRevision, {
              ...conflict.serverSnapshot,
              [mergeField]: mergedText,
            })
          }
        >
          Save merged text
        </button>
      </div>
    </article>
  );
}

export function ConflictResolutionPanel(props: ConflictResolutionPanelProps) {
  const { conflicts, busy, onResolve } = props;

  if (conflicts.length === 0) {
    return null;
  }

  return (
    <section aria-label="Sync conflicts" style={{ margin: "1rem 0" }}>
      <h2 style={{ margin: "0 0 0.5rem", fontSize: "1.1rem" }}>Sync conflicts</h2>
      {conflicts.map((conflict) => (
        <ConflictItem
          key={conflict.conflictId}
          conflict={conflict}
          busy={busy}
          onResolve={onResolve}
        />
      ))}
    </section>
  );
}
