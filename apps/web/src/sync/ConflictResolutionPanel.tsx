import type { SyncConflict, SyncConflictResolution, SyncPayload } from "@lector/contracts";
import { Check, Copy, GitMerge, Smartphone } from "lucide-react";
import { useState } from "react";
import { Badge } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import {
  type ContextMenuItemDef,
  copyTextToClipboard,
  shouldAllowNativeContextMenu,
  useContextMenu,
} from "../components/ui/context-menu.js";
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
  const { openContextMenu } = useContextMenu();
  const mergeField = conflict.entityType === "vocabulary_entry" ? "definition" : "note";
  const entityLabel =
    conflict.entityType === "vocabulary_entry"
      ? "saved word"
      : conflict.entityType === "annotation"
        ? "note"
        : "reading setting";
  const mergeValid = mergedText.trim() !== "";

  const handleSaveMerge = () => {
    if (busy || !mergeValid) {
      return;
    }
    onResolve(conflict.conflictId, "manual_merge", conflict.serverRevision, {
      ...conflict.serverSnapshot,
      [mergeField]: mergedText,
    });
  };

  const menuItems: ContextMenuItemDef[] = [
    {
      kind: "action",
      id: `conflict-keep-server-${conflict.conflictId}`,
      label: "Keep online copy",
      icon: <Check className="size-4" strokeWidth={1.9} />,
      disabled: busy,
      onSelect: () => onResolve(conflict.conflictId, "keep_server", conflict.serverRevision),
    },
    {
      kind: "action",
      id: `conflict-keep-device-${conflict.conflictId}`,
      label: "Keep this device",
      icon: <Smartphone className="size-4" strokeWidth={1.9} />,
      disabled: busy,
      onSelect: () => onResolve(conflict.conflictId, "keep_device", conflict.serverRevision),
    },
    {
      kind: "action",
      id: `conflict-save-merge-${conflict.conflictId}`,
      label: "Save combined text",
      icon: <GitMerge className="size-4" strokeWidth={1.9} />,
      disabled: busy || !mergeValid,
      onSelect: handleSaveMerge,
    },
    {
      kind: "separator",
      id: `conflict-sep-${conflict.conflictId}`,
    },
    {
      kind: "action",
      id: `conflict-copy-server-${conflict.conflictId}`,
      label: "Copy online copy",
      icon: <Copy className="size-4" strokeWidth={1.9} />,
      onSelect: () => {
        void copyTextToClipboard(serverText);
      },
    },
    {
      kind: "action",
      id: `conflict-copy-device-${conflict.conflictId}`,
      label: "Copy this device's copy",
      icon: <Copy className="size-4" strokeWidth={1.9} />,
      onSelect: () => {
        void copyTextToClipboard(deviceText);
      },
    },
    {
      kind: "action",
      id: `conflict-copy-merged-${conflict.conflictId}`,
      label: "Copy combined text",
      icon: <Copy className="size-4" strokeWidth={1.9} />,
      onSelect: () => {
        void copyTextToClipboard(mergedText);
      },
    },
  ];

  return (
    <article
      onContextMenu={(event) => {
        if (shouldAllowNativeContextMenu(event.target)) {
          return;
        }
        openContextMenu(event, { items: menuItems, label: `Two versions of ${entityLabel}` });
      }}
      className="rounded-[16px] bg-[var(--surface-soft)] p-4 font-sans text-[var(--foreground)] sm:rounded-[20px] sm:p-6"
    >
      <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <strong
          data-selectable="true"
          className="select-text font-display text-[1.125rem] font-medium capitalize text-[var(--foreground)]"
        >
          {entityLabel} has two versions
        </strong>
        <Badge variant="warning">Needs your choice</Badge>
      </header>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <section aria-label="Online version" className="rounded-[12px] bg-[var(--background)] p-3 sm:rounded-[14px] sm:p-4">
          <h3 className="m-0 mb-2 text-[0.75rem] font-medium tracking-[0.04em] text-[var(--muted-foreground)] uppercase">
            Online version
          </h3>
          <pre
            data-selectable="true"
            className="select-text m-0 whitespace-pre-wrap break-words font-sans text-[0.875rem] leading-relaxed text-[var(--foreground)]"
          >
            {serverText}
          </pre>
        </section>

        <section aria-label="This device" className="rounded-[12px] bg-[var(--background)] p-3 sm:rounded-[14px] sm:p-4">
          <h3 className="m-0 mb-2 text-[0.75rem] font-medium tracking-[0.04em] text-[var(--muted-foreground)] uppercase">
            This device
          </h3>
          <pre
            data-selectable="true"
            className="select-text m-0 whitespace-pre-wrap break-words font-sans text-[0.875rem] leading-relaxed text-[var(--foreground)]"
          >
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
          Combined text
        </label>
        <Textarea
          id={`merge-${conflict.conflictId}`}
          rows={3}
          value={mergedText}
          disabled={busy}
          data-selectable="true"
          onChange={(event) => setMergedText(event.target.value)}
          className="select-text bg-[var(--background)] hover:bg-[var(--background)]"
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
          Keep online copy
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
          disabled={busy || !mergeValid}
          onClick={handleSaveMerge}
        >
          Save combined text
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
    <section aria-label="Changes to review" className="my-6 flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="m-0 font-display text-[1.25rem] leading-tight font-medium text-[var(--foreground)] sm:text-[1.5rem]">
          Changes to review
        </h2>
        <p className="m-0 text-[0.875rem] text-[var(--muted-foreground)]">
          Two different versions were saved — choose which one to keep.
        </p>
      </div>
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
