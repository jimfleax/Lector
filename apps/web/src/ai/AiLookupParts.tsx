import type { AiResponseData, AiTask } from "@lector/contracts";
import { Database, HardDrive, RotateCcw, ShieldCheck, Sparkles } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/lib/utils.js";
import type { AiStructuredError } from "./api.js";
import { formatAiOutputBlocks } from "./auto-lookup.js";
import type { PendingAiConsent } from "./useAi.js";

export const LOOKUP_TASKS: ReadonlyArray<{
  readonly id: AiTask;
  readonly label: string;
  readonly shortLabel: string;
}> = [
  { id: "define", label: "Define", shortLabel: "Def" },
  { id: "explain", label: "Explain", shortLabel: "Exp" },
  { id: "translate", label: "Translate", shortLabel: "Trans" },
  { id: "summarize", label: "Summarize", shortLabel: "Summ" },
];

export function getCacheBadge(result: AiResponseData): {
  readonly label: string;
  readonly variant: "accent" | "neutral" | "success";
} {
  if (result.cacheTier === "client_idb") {
    return { label: "Saved on this device", variant: "accent" };
  }
  if (result.cacheTier === "server_shared") {
    return { label: "Quick answer", variant: "neutral" };
  }
  if (result.cacheTier === "server_private") {
    return { label: "Saved for you", variant: "neutral" };
  }
  if (result.cacheHit) {
    return {
      label: result.cacheScope === "shared_public" ? "Quick answer" : "Saved for you",
      variant: "neutral",
    };
  }
  return { label: "Fresh answer", variant: "success" };
}

/**
 * Quiet inline source indicator replacing pill badges in AI lookup headers.
 */
export function AiSourceIndicator({
  result,
  className,
}: {
  readonly result: AiResponseData;
  readonly className?: string | undefined;
}) {
  const { label, variant } = getCacheBadge(result);
  const Icon =
    result.cacheTier === "client_idb" ? HardDrive : label === "Fresh answer" ? Sparkles : Database;

  return (
    <span
      data-slot="ai-source-indicator"
      title={label}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 font-sans text-[0.6875rem] font-normal leading-none text-[var(--reader-muted,var(--muted-foreground))]",
        className,
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn(
          "size-3 shrink-0",
          variant === "success"
            ? "text-[var(--reader-accent,var(--ns-accent))] opacity-80"
            : "opacity-70",
        )}
        strokeWidth={1.75}
      />
      <span>{label}</span>
    </span>
  );
}

export function getFriendlyErrorMessage(error: AiStructuredError): string {
  if (error.status === 429) {
    return error.retryAfterSeconds !== undefined
      ? `You've reached today's lookup limit. Try again in ${error.retryAfterSeconds} seconds.`
      : "You've reached today's lookup limit. You can keep reading and highlighting normally.";
  }
  if (error.status === 503) {
    return "AI lookup isn't available right now. Highlights and notes still work — try again in a moment.";
  }
  if (error.status === 0) {
    return "You appear to be offline. Saved definitions still open instantly.";
  }
  return error.message;
}

export function AiProseContent({
  text,
  compact = false,
}: {
  readonly text: string;
  readonly compact?: boolean | undefined;
}) {
  const blocks = useMemo(() => formatAiOutputBlocks(text), [text]);
  if (blocks.length === 0) {
    return null;
  }
  const seenKeys = new Map<string, number>();
  const nextKey = (base: string): string => {
    const count = (seenKeys.get(base) ?? 0) + 1;
    seenKeys.set(base, count);
    return `${base}#${count}`;
  };
  return (
    <div
      data-selectable="true"
      className={cn(
        "flex select-text flex-col text-[var(--reader-ink,var(--popover-foreground))]",
        compact ? "gap-2 text-[0.9375rem] leading-[1.58]" : "gap-3 text-[0.9375rem] leading-[1.65]",
      )}
    >
      {blocks.map((block) => {
        if (block.kind === "heading") {
          return (
            <h4
              key={nextKey(`h:${block.text}`)}
              className="m-0 pt-0.5 font-sans text-[0.6875rem] font-semibold uppercase tracking-[0.06em] text-[var(--reader-muted,var(--muted-foreground))]"
            >
              {block.text}
            </h4>
          );
        }
        if (block.kind === "bullet") {
          const listKey = nextKey(`ul:${block.items.join("|")}`);
          return (
            <ul
              key={listKey}
              className={cn("m-0 flex list-disc flex-col pl-4", compact ? "gap-1" : "gap-1.5 pl-5")}
            >
              {block.items.map((item) => (
                <li
                  key={nextKey(`li:${listKey}:${item}`)}
                  className={cn(
                    "font-sans leading-relaxed",
                    compact ? "text-[0.8125rem]" : "text-[0.875rem]",
                  )}
                >
                  {item}
                </li>
              ))}
            </ul>
          );
        }
        return (
          <p
            key={nextKey(`p:${block.text}`)}
            className={cn(
              "m-0 font-display",
              compact ? "text-[0.9375rem] leading-[1.58]" : "text-[1rem] leading-[1.65]",
            )}
          >
            {block.text}
          </p>
        );
      })}
    </div>
  );
}

export function AiConsentCard({
  pendingConsent,
  compact = false,
  onConfirm,
  onCancel,
}: {
  readonly pendingConsent: PendingAiConsent;
  readonly compact?: boolean | undefined;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  return (
    <section
      aria-label="AI lookup disclosure"
      className={cn(
        "flex flex-col rounded-[14px] border border-[var(--reader-accent-ring,var(--border))] bg-[var(--reader-accent-soft,var(--surface-soft))]/55",
        compact ? "gap-2.5 p-3" : "gap-3 p-3.5",
      )}
    >
      <div className="flex items-center gap-2">
        <ShieldCheck
          className="size-4 shrink-0 text-[var(--reader-accent,var(--ns-accent))]"
          strokeWidth={1.75}
          aria-hidden="true"
        />
        <span className="text-[0.8125rem] font-semibold text-[var(--reader-ink,var(--popover-foreground))]">
          Allow AI lookups
        </span>
      </div>
      <p
        className={cn(
          "m-0 leading-relaxed text-[var(--reader-muted,var(--muted-foreground))]",
          compact ? "text-[0.75rem]" : "text-[0.8125rem]",
        )}
      >
        {pendingConsent.retentionDisclosure}
      </p>
      {pendingConsent.disclosureWarnings.length > 0 && (
        <ul className="m-0 flex list-disc flex-col gap-1 pl-4 text-[0.75rem] text-[var(--reader-muted,var(--muted-foreground))]">
          {pendingConsent.disclosureWarnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={onConfirm} className="rounded-[9px]">
          Allow &amp; look up
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onCancel}
          className="rounded-[9px]"
        >
          Not now
        </Button>
      </div>
      <span className="text-[0.6875rem] text-[var(--reader-muted,var(--muted-foreground))]">
        {compact
          ? "Saved for now · Turn off anytime in more options."
          : "Saved for now — you can turn this off anytime below."}
      </span>
    </section>
  );
}

export function AiLoadingSkeleton({
  activeTask,
  streamingText,
  compact = false,
  onCancel,
}: {
  readonly activeTask: AiTask;
  readonly streamingText?: string | undefined;
  readonly compact?: boolean | undefined;
  readonly onCancel?: (() => void) | undefined;
}) {
  const hasStream = Boolean(streamingText && streamingText.length > 0);
  const label = hasStream
    ? activeTask === "define"
      ? "Defining…"
      : activeTask === "translate"
        ? "Translating…"
        : activeTask === "summarize"
          ? "Summarizing…"
          : "Explaining…"
    : activeTask === "define"
      ? "Finding definition…"
      : activeTask === "translate"
        ? "Translating excerpt…"
        : activeTask === "summarize"
          ? "Summarizing passage…"
          : "Explaining in context…";

  return (
    <div
      className={cn(
        "flex flex-col rounded-[14px] bg-[var(--reader-surface,var(--surface-soft))]",
        compact ? "gap-2.5 p-3" : "gap-3 p-4",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span
          role="status"
          aria-live="polite"
          className="inline-flex items-center gap-1.5 text-[0.75rem] font-medium text-[var(--reader-muted,var(--muted-foreground))]"
        >
          <Sparkles
            className="size-3.5 animate-pulse text-[var(--reader-accent,var(--ns-accent))]"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          {label}
        </span>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="cursor-pointer border-0 bg-transparent p-0 text-[0.75rem] text-[var(--reader-muted,var(--muted-foreground))] underline-offset-2 hover:text-[var(--reader-ink,var(--popover-foreground))] hover:underline"
          >
            Cancel
          </button>
        )}
      </div>
      {hasStream && streamingText ? (
        <div className="relative">
          <AiProseContent text={streamingText} compact={compact} />
          <span
            aria-hidden="true"
            className="mt-1 inline-block h-3.5 w-1.5 animate-pulse rounded-[2px] bg-[var(--reader-accent,var(--ns-accent))] align-middle"
          />
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="h-3 w-11/12 animate-pulse rounded-full bg-[var(--reader-border,var(--border))]/80" />
          <div className="h-3 w-4/5 animate-pulse rounded-full bg-[var(--reader-border,var(--border))]/60" />
          <div className="h-3 w-2/3 animate-pulse rounded-full bg-[var(--reader-border,var(--border))]/45" />
        </div>
      )}
    </div>
  );
}

export function AiErrorCard({
  error,
  compact = false,
  onRetry,
}: {
  readonly error: AiStructuredError;
  readonly compact?: boolean | undefined;
  readonly onRetry?: (() => void) | undefined;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col rounded-[14px] border border-[var(--destructive)]/25 bg-[var(--destructive-soft)]/70 text-[var(--reader-ink,var(--popover-foreground))]",
        compact ? "gap-2 p-3" : "gap-2.5 p-3.5",
      )}
    >
      <p className="m-0 text-[0.8125rem] leading-relaxed">{getFriendlyErrorMessage(error)}</p>
      {onRetry && (
        <div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onRetry}
            className="h-7 gap-1.5 rounded-[8px] px-2.5 text-[0.75rem] pointer-coarse:min-h-10"
          >
            <RotateCcw className="size-3" strokeWidth={1.75} aria-hidden="true" />
            Retry
          </Button>
        </div>
      )}
    </div>
  );
}
