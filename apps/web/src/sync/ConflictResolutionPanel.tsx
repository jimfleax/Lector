import type { SyncConflict, SyncConflictResolution, SyncPayload } from "@lector/contracts";
import { useState } from "react";
import { Badge } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import { Separator } from "../components/ui/separator.js";
import { Textarea } from "../components/ui/textarea.js";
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
  const entityLabel = conflict.entityType.replace(/_/g, " ");

  return (
    <article className="rounded-[20px] bg-[var(--surface-soft)] p-5 font-sans text-[var(--foreground)] sm:p-6">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <strong className="font-display text-[1.125rem] font-medium capitalize text-[var(--foreground)]">
          {entityLabel} conflict
        </strong>
        <Badge variant="warning">rev {conflict.serverRevision}</Badge>
      </header>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <section aria-label="Server version" className="rounded-[14px] bg-[var(--background)] p-4">
          <h3 className="m-0 mb-2 text-[0.75rem] font-medium tracking-[0.04em] text-[var(--muted-foreground)] uppercase">
            Server version
          </h3>
          <pre className="m-0 whitespace-pre-wrap break-words font-sans text-[0.875rem] leading-relaxed text-[var(--foreground)]">
            {serverText}
          </pre>
        </section>

        <section aria-label="This device" className="rounded-[14px] bg-[var(--background)] p-4">
          <h3 className="m-0 mb-2 text-[0.75rem] font-medium tracking-[0.04em] text-[var(--muted-foreground)] uppercase">
            This device
          </h3>
          <pre className="m-0 whitespace-pre-wrap break-words font-sans text-[0.875rem] leading-relaxed text-[var(--foreground)]">
            {deviceText}
          </pre>
        </section>
      </div>

      <Separator className="my-4" />

      <div className="mb-4">
        <label
          htmlFor={`merge-${conflict.conflictId}`}
          className="mb-1.5 block text-[0.8125rem] font-medium text-[var(--muted-foreground)]"
        >
          Merged text
        </label>
        <Textarea
          id={`merge-${conflict.conflictId}`}
          rows={3}
          value={mergedText}
          disabled={busy}
          onChange={(event) => setMergedText(event.target.value)}
          className="bg-[var(--background)] hover:bg-[var(--background)]"
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => onResolve(conflict.conflictId, "keep_server", conflict.serverRevision)}
        >
          Keep server
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => onResolve(conflict.conflictId, "keep_device", conflict.serverRevision)}
        >
          Keep this device
        </Button>
        <Button
          type="button"
          variant="default"
          size="sm"
          disabled={busy || mergedText.trim() === ""}
          onClick={() =>
            onResolve(conflict.conflictId, "manual_merge", conflict.serverRevision, {
              ...conflict.serverSnapshot,
              [mergeField]: mergedText,
            })
          }
        >
          Save merged text
        </Button>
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
    <section aria-label="Sync conflicts" className="my-6 flex flex-col gap-4">
      <h2 className="m-0 font-display text-[1.5rem] leading-tight font-medium text-[var(--foreground)]">
        Sync conflicts
      </h2>
      <div className="flex flex-col gap-3">
        {conflicts.map((conflict) => (
          <ConflictItem
            key={conflict.conflictId}
            conflict={conflict}
            busy={busy}
            onResolve={onResolve}
          />
        ))}
      </div>
    </section>
  );
}
