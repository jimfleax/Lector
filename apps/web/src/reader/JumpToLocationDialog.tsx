import type { BookFormat } from "@lector/contracts";
import { type BookMetricsIndex, type ReaderAnchor, locationToPosition } from "@lector/reader-core";
import { type FormEvent, useEffect, useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import { Input } from "@/components/ui/input.js";
import type { ReaderThemeCssProperties } from "../theme/reader-theme-types.js";

export interface ResolveJumpTargetInput {
  readonly format: BookFormat;
  readonly metricsIndex: BookMetricsIndex;
  readonly targetValue: number;
  readonly textLength?: number | undefined;
}

export type ResolveJumpTargetResult =
  | {
      readonly ok: true;
      readonly anchor: ReaderAnchor;
      readonly percentage: number;
      readonly chapterLabel?: string | undefined;
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

export function resolveJumpTarget(input: ResolveJumpTargetInput): ResolveJumpTargetResult {
  const { format, metricsIndex, targetValue, textLength } = input;
  if (!Number.isFinite(targetValue) || !Number.isInteger(targetValue)) {
    return { ok: false, error: "Enter a whole number." };
  }

  if (format === "pdf") {
    const maxPage = metricsIndex.totalPages ?? 1;
    if (targetValue < 1 || targetValue > maxPage) {
      return {
        ok: false,
        error: `Enter a page between 1 and ${maxPage.toLocaleString("en-US")}.`,
      };
    }
    const percentage = maxPage <= 1 ? 100 : Math.round(((targetValue - 1) / (maxPage - 1)) * 100);
    return {
      ok: true,
      anchor: {
        format: "pdf",
        version: 1,
        payload: { kind: "pdf", page: targetValue },
      },
      percentage,
    };
  }

  const maxLoc = Math.max(1, metricsIndex.totalLocations);
  if (targetValue < 1 || targetValue > maxLoc) {
    return {
      ok: false,
      error: `Enter a location between 1 and ${maxLoc.toLocaleString("en-US")}.`,
    };
  }

  const pos = locationToPosition(metricsIndex, targetValue);
  const percentage = Math.round(pos.globalProgression * 100);

  if (format === "epub") {
    const section = metricsIndex.sections[pos.sectionIndex];
    const chapter = metricsIndex.chapters.find(
      (ch) => pos.sectionIndex >= ch.startSectionIndex && pos.sectionIndex <= ch.endSectionIndex,
    );
    return {
      ok: true,
      anchor: {
        format: "epub",
        version: 1,
        payload: {
          kind: "epub",
          ...(section?.href ? { href: section.href } : {}),
          progression: pos.globalProgression,
        },
      },
      percentage,
      ...(chapter ? { chapterLabel: chapter.label } : {}),
    };
  }

  const approxLength =
    typeof textLength === "number" && Number.isFinite(textLength) && textLength > 0
      ? textLength
      : metricsIndex.totalBytes;
  const startOffset = Math.max(0, Math.round(pos.globalProgression * approxLength));

  if (format === "txt") {
    return {
      ok: true,
      anchor: {
        format: "txt",
        version: 1,
        payload: { kind: "txt", startOffset, endOffset: startOffset },
      },
      percentage,
    };
  }

  return {
    ok: true,
    anchor: {
      format: "html",
      version: 1,
      payload: { kind: "html", startOffset, endOffset: startOffset },
    },
    percentage,
  };
}

export interface JumpToLocationDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly format: BookFormat;
  readonly metricsIndex: BookMetricsIndex | null | undefined;
  readonly currentLocation?: number | undefined;
  readonly currentPage?: number | undefined;
  readonly textLength?: number | undefined;
  readonly onJump: (anchor: ReaderAnchor) => void;
  readonly themeVars?: ReaderThemeCssProperties | undefined;
}

export function JumpToLocationDialog({
  open,
  onOpenChange,
  format,
  metricsIndex,
  currentLocation,
  currentPage,
  textLength,
  onJump,
  themeVars,
}: JumpToLocationDialogProps) {
  const isPdf = format === "pdf";
  const maxValue = isPdf ? (metricsIndex?.totalPages ?? 1) : (metricsIndex?.totalLocations ?? 1);
  const currentValue = isPdf ? (currentPage ?? 1) : (currentLocation ?? 1);
  const unitLabel = isPdf ? "Page" : "Location";

  const [rawValue, setRawValue] = useState(String(currentValue));
  const [submittedError, setSubmittedError] = useState<string | null>(null);
  const inputId = useId();
  const errorId = useId();

  useEffect(() => {
    if (open) {
      setRawValue(String(currentValue));
      setSubmittedError(null);
    }
  }, [currentValue, open]);

  const preview = useMemo(() => {
    if (!metricsIndex) return null;
    const trimmed = rawValue.trim();
    if (trimmed === "") return null;
    const num = Number(trimmed);
    return resolveJumpTarget({ format, metricsIndex, targetValue: num, textLength });
  }, [format, metricsIndex, rawValue, textLength]);
  const hasInvalidPreview = Boolean(submittedError || (preview && !preview.ok));

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!metricsIndex) {
      setSubmittedError("Location data is not ready yet.");
      return;
    }
    const parsed = Number(rawValue.trim());
    const result = resolveJumpTarget({ format, metricsIndex, targetValue: parsed, textLength });
    if (!result.ok) {
      setSubmittedError(result.error);
      return;
    }
    onJump(result.anchor);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        style={themeVars}
        className="max-w-[calc(100vw-1.5rem)] border-[var(--reader-border)] bg-[var(--reader-canvas)] p-4 text-[var(--reader-ink)] sm:max-w-sm sm:p-6"
      >
        <DialogHeader>
          <DialogTitle className="font-display text-[var(--reader-ink)]">
            Go to {isPdf ? "page" : "location"}
          </DialogTitle>
          <DialogDescription className="text-[var(--reader-muted)]">
            Currently at {isPdf ? "Page" : "Loc"} {currentValue.toLocaleString("en-US")} of{" "}
            {maxValue.toLocaleString("en-US")}.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor={inputId}
              className="font-sans text-[0.75rem] font-medium text-[var(--reader-muted)]"
            >
              {unitLabel} number (1–{maxValue.toLocaleString("en-US")})
            </label>
            <Input
              id={inputId}
              type="number"
              inputMode="numeric"
              min={1}
              max={maxValue}
              step={1}
              value={rawValue}
              aria-invalid={hasInvalidPreview || undefined}
              aria-describedby={hasInvalidPreview ? errorId : undefined}
              onChange={(event) => {
                setRawValue(event.target.value);
                setSubmittedError(null);
              }}
              autoFocus
              className="border-[var(--reader-border)] bg-[var(--reader-surface)] tabular-nums text-[var(--reader-ink)] focus-visible:border-[var(--reader-accent)]"
            />
            {submittedError ? (
              <p id={errorId} role="alert" className="m-0 text-[0.75rem] text-[var(--destructive)]">
                {submittedError}
              </p>
            ) : preview?.ok ? (
              <p className="m-0 text-[0.75rem] tabular-nums text-[var(--reader-muted)]">
                ~{preview.percentage}%{preview.chapterLabel ? ` · ${preview.chapterLabel}` : ""}
              </p>
            ) : preview && !preview.ok ? (
              <p id={errorId} className="m-0 text-[0.75rem] text-[var(--destructive)]">
                {preview.error}
              </p>
            ) : null}
          </div>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onOpenChange(false)}
              className="text-[var(--reader-muted)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)]"
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={preview !== null && !preview.ok}>
              Jump
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
