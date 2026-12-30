import type { AiResponseData, AiTask } from "@lector/contracts";
import {
  BookOpenText,
  BookmarkPlus,
  Check,
  Copy,
  Database,
  HardDrive,
  Highlighter,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Star,
  X,
} from "lucide-react";
import {
  type MouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { AiStructuredError } from "@/ai/api.js";
import {
  TRANSLATE_LANGUAGE_OPTIONS,
  formatAiOutputBlocks,
  truncateSelectionQuote,
} from "@/ai/auto-lookup.js";
import type { PendingAiConsent } from "@/ai/useAi.js";
import { Button } from "@/components/ui/button.js";
import {
  type ContextMenuItemDef,
  copyTextToClipboard,
  shouldAllowNativeContextMenu,
  useContextMenu,
} from "@/components/ui/context-menu.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.js";
import { Separator } from "@/components/ui/separator.js";
import { Switch } from "@/components/ui/switch.js";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs.js";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group.js";
import { TooltipProvider } from "@/components/ui/tooltip.js";
import { cn } from "@/lib/utils.js";
import { SpeakButton } from "@/tts/SpeakButton.js";
import { READER_TOUCH_HIT_TARGET_CLASS } from "./reader-ui-constants.js";
import type { ReaderThemeCssProperties } from "./reader-themes.js";

export type ReaderSidebarTab = "lookup" | "annotations" | "review" | "catchup";

export interface ReaderLookupState {
  readonly selectedText: string | null;
  readonly activeTask: AiTask;
  readonly translateLanguage: string;
  readonly result: AiResponseData | null;
  readonly streamingText?: string | undefined;
  readonly error: AiStructuredError | null;
  readonly loading: boolean;
  readonly pendingConsent: PendingAiConsent | null;
  readonly acceptedConsentVersion: string | null;
  readonly autoLookup: boolean;
  readonly onChangeAutoLookup: (enabled: boolean) => void;
  readonly onSelectTask: (task: AiTask) => void;
  readonly onChangeTranslateLanguage: (language: string) => void;
  readonly onConfirmConsent: () => void;
  readonly onCancelConsent: () => void;
  readonly onRevokeConsent?: (() => void) | undefined;
  readonly onRetry?: (() => void) | undefined;
  readonly onCancelLoading?: (() => void) | undefined;
  readonly onSaveWord?: ((term: string, aiDefinition?: string) => void) | undefined;
  readonly onCopyOutput?: ((text: string) => void) | undefined;
  readonly isSpeaking?: boolean | undefined;
  readonly onSpeak?: ((text: string) => void) | undefined;
}

export interface ReaderLookupSidebarProps {
  readonly open: boolean;
  readonly activeTab: ReaderSidebarTab;
  readonly onChangeTab: (tab: ReaderSidebarTab) => void;
  readonly onClose: () => void;
  readonly showLookupTab: boolean;
  readonly showAnnotationsTab: boolean;
  readonly showReviewTab: boolean;
  readonly showCatchUpTab?: boolean | undefined;
  readonly lookup?: ReaderLookupState | undefined;
  readonly annotationsContent?: ReactNode;
  readonly reviewContent?: ReactNode;
  readonly catchUpContent?: ReactNode;
  readonly className?: string | undefined;
  readonly themeVars?: ReaderThemeCssProperties | undefined;
}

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

export function ReaderLookupPanelBody({
  lookup,
  themeVars,
}: {
  readonly lookup: ReaderLookupState;
  readonly themeVars?: ReaderThemeCssProperties | undefined;
}) {
  const { openContextMenu } = useContextMenu();
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoLookupId = useId();
  const translateLangId = useId();

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const hasSelection = lookup.selectedText !== null && lookup.selectedText.trim() !== "";
  const activeResultMatchesTask =
    lookup.result !== null && lookup.result.task === lookup.activeTask;

  const scheduleCopyReset = () => {
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setCopyState("idle");
    }, 1600);
  };

  const handleCopy = () => {
    if (!lookup.result) {
      return;
    }
    const text = lookup.result.outputText;
    if (lookup.onCopyOutput) {
      lookup.onCopyOutput(text);
      setCopyState("copied");
      scheduleCopyReset();
      return;
    }
    void copyTextToClipboard(text).then((ok) => {
      setCopyState(ok ? "copied" : "failed");
      scheduleCopyReset();
    });
  };

  const handleContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    if (shouldAllowNativeContextMenu(event.target)) {
      return;
    }
    const outputText = lookup.result?.outputText ?? lookup.streamingText ?? "";
    const items: ContextMenuItemDef[] = [];
    if (outputText.trim() !== "") {
      items.push({
        kind: "action",
        id: "lookup-copy-output",
        label: "Copy answer",
        icon: <Copy className="size-4" strokeWidth={1.9} />,
        onSelect: () => {
          if (lookup.onCopyOutput) {
            lookup.onCopyOutput(outputText);
          } else {
            void copyTextToClipboard(outputText);
          }
        },
      });
    }
    if (lookup.onSaveWord && hasSelection && lookup.selectedText !== null) {
      const term = lookup.selectedText;
      const aiDef = lookup.result?.task === "define" ? lookup.result.outputText : undefined;
      items.push({
        kind: "action",
        id: "lookup-save-vocabulary",
        label: "Save to vocabulary",
        icon: <BookmarkPlus className="size-4" strokeWidth={1.9} />,
        onSelect: () => lookup.onSaveWord?.(term, aiDef),
      });
    }
    if (lookup.onRetry) {
      items.push({
        kind: "action",
        id: "lookup-retry",
        label: "Retry",
        icon: <RotateCcw className="size-4" strokeWidth={1.9} />,
        onSelect: lookup.onRetry,
      });
    }
    items.push({
      kind: "submenu",
      id: "lookup-task-submenu",
      label: "Task",
      icon: <Sparkles className="size-4" strokeWidth={1.9} />,
      disabled: lookup.loading,
      items: LOOKUP_TASKS.map((task) => ({
        kind: "action" as const,
        id: `lookup-task-${task.id}`,
        label: task.label,
        checked: lookup.activeTask === task.id,
        onSelect: () => lookup.onSelectTask(task.id),
      })),
    });
    items.push({
      kind: "action",
      id: "lookup-toggle-auto",
      label: "Auto-lookup on select",
      icon: <Sparkles className="size-4" strokeWidth={1.9} />,
      checked: lookup.autoLookup,
      onSelect: () => lookup.onChangeAutoLookup(!lookup.autoLookup),
    });
    openContextMenu(event, { items, label: "Lookup actions" });
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: passive contextmenu handler for lookup sidebar
    <div
      onContextMenu={handleContextMenu}
      className="flex h-full flex-col gap-4 font-sans text-[var(--reader-ink)]"
    >
      {/* Auto-lookup preference toggle */}
      <div className="flex items-center justify-between gap-3 rounded-[12px] bg-[var(--reader-surface)] px-3 py-2.5">
        <div className="flex flex-col gap-0.5">
          <label
            htmlFor={autoLookupId}
            className="cursor-pointer text-[0.8125rem] font-medium text-[var(--reader-ink)]"
          >
            Auto-lookup on select
          </label>
          <span className="text-[0.6875rem] text-[var(--reader-muted)]">
            Defines words or explains passages automatically
          </span>
        </div>
        <Switch
          id={autoLookupId}
          checked={lookup.autoLookup}
          onCheckedChange={lookup.onChangeAutoLookup}
        />
      </div>

      {/* Selected excerpt + task controls */}
      {hasSelection && lookup.selectedText !== null ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <blockquote
              data-selectable="true"
              className="m-0 min-w-0 flex-1 select-text border-l-2 border-[var(--reader-accent)]/60 pl-3 font-display text-[1.0625rem] italic leading-snug text-[var(--reader-ink)]"
            >
              {truncateSelectionQuote(lookup.selectedText, 240)}
            </blockquote>
            {lookup.onSpeak && (
              <TooltipProvider delayDuration={300}>
                <SpeakButton
                  speaking={Boolean(lookup.isSpeaking)}
                  label="Listen to selection"
                  tooltipSide="left"
                  onClick={() => lookup.onSpeak?.(lookup.selectedText ?? "")}
                />
              </TooltipProvider>
            )}
          </div>

          <Tabs
            value={lookup.activeTask}
            onValueChange={(value) => lookup.onSelectTask(value as AiTask)}
            className="gap-0"
          >
            <TabsList
              aria-label="Lookup mode"
              className="flex w-full gap-1 rounded-[11px] bg-[var(--reader-surface)] p-1"
            >
              {LOOKUP_TASKS.map((task) => (
                <TabsTrigger
                  key={task.id}
                  value={task.id}
                  disabled={lookup.loading}
                  className="flex-1 rounded-[8px] px-2 py-1.5 text-[0.75rem] text-[var(--reader-muted)] hover:text-[var(--reader-ink)] focus-visible:outline-[var(--reader-accent)] data-[state=active]:bg-[var(--reader-accent-soft)] data-[state=active]:text-[var(--reader-accent)] data-[state=active]:shadow-none dark:data-[state=active]:bg-[var(--reader-accent-soft)] dark:data-[state=active]:text-[var(--reader-accent)] [@media(pointer:coarse)]:min-h-10"
                >
                  {task.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>

          {lookup.activeTask === "translate" && (
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={translateLangId}
                className="text-[0.75rem] font-medium text-[var(--reader-muted)]"
              >
                Translate to
              </label>
              <Select
                value={lookup.translateLanguage}
                disabled={lookup.loading}
                onValueChange={lookup.onChangeTranslateLanguage}
              >
                <SelectTrigger
                  id={translateLangId}
                  aria-label="Translate to"
                  className="h-8 w-auto min-w-[8rem] rounded-[9px] border border-[var(--reader-border)] bg-[var(--reader-canvas)] px-2.5 text-[0.8125rem] text-[var(--reader-ink)] hover:bg-[var(--reader-surface)] focus-visible:border-[var(--reader-accent)]"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent
                  style={themeVars}
                  className="border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[var(--reader-ink)]"
                >
                  {TRANSLATE_LANGUAGE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.code} value={opt.code}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col items-start gap-2 rounded-[14px] border border-dashed border-[var(--reader-border)] bg-[var(--reader-surface)]/50 p-4">
          <BookOpenText
            className="size-4 text-[var(--reader-accent)]"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <p className="m-0 text-[0.875rem] leading-relaxed text-[var(--reader-muted)]">
            Select a word or sentence in the book to see its definition or explanation here.
          </p>
        </div>
      )}

      {/* One-time remembered inline consent prompt */}
      {lookup.pendingConsent !== null && !lookup.loading && (
        <AiConsentCard
          pendingConsent={lookup.pendingConsent}
          onConfirm={lookup.onConfirmConsent}
          onCancel={lookup.onCancelConsent}
        />
      )}

      {/* Loading / live streaming state */}
      {lookup.loading && (
        <AiLoadingSkeleton
          activeTask={lookup.activeTask}
          streamingText={lookup.streamingText}
          onCancel={lookup.onCancelLoading}
        />
      )}

      {/* Non-blocking error / offline / quota state */}
      {lookup.error !== null && !lookup.loading && (
        <AiErrorCard error={lookup.error} onRetry={lookup.onRetry} />
      )}

      {/* Result prose */}
      {lookup.result !== null && !lookup.loading && lookup.pendingConsent === null && (
        <section
          aria-label="AI lookup result"
          className={cn(
            "flex flex-col gap-3 rounded-[14px] bg-[var(--reader-surface)] p-4",
            !activeResultMatchesTask && "opacity-75",
          )}
        >
          <header className="flex items-center justify-between gap-2">
            <span className="text-[0.6875rem] font-semibold uppercase tracking-[0.06em] text-[var(--reader-muted)]">
              {lookup.result.task}
            </span>
            <AiSourceIndicator result={lookup.result} />
          </header>

          <AiProseContent text={lookup.result.outputText} />

          <Separator className="bg-[var(--reader-border)]" />

          <footer className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[0.6875rem] tabular-nums text-[var(--reader-muted)]">
              {lookup.result.remainingDailyForTask !== undefined
                ? `${lookup.result.remainingDailyForTask} left today`
                : "Based on this passage"}
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleCopy}
                className="h-7 gap-1 rounded-[8px] px-2 text-[0.75rem] text-[var(--reader-muted)] hover:text-[var(--reader-ink)] [@media(pointer:coarse)]:min-h-10"
              >
                {copyState === "copied" ? (
                  <Check className="size-3" strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Copy className="size-3" strokeWidth={1.75} aria-hidden="true" />
                )}
                <span>
                  {copyState === "copied"
                    ? "Copied"
                    : copyState === "failed"
                      ? "Copy failed"
                      : "Copy"}
                </span>
              </Button>
              {lookup.onSaveWord && hasSelection && lookup.selectedText !== null && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    lookup.onSaveWord?.(
                      lookup.selectedText ?? "",
                      lookup.result?.task === "define" ? lookup.result.outputText : undefined,
                    )
                  }
                  className="h-7 gap-1 rounded-[8px] px-2.5 text-[0.75rem] [@media(pointer:coarse)]:min-h-10"
                >
                  <BookmarkPlus className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  <span>Save word</span>
                </Button>
              )}
            </div>
          </footer>
        </section>
      )}

      {/* Remembered consent status footer */}
      {lookup.acceptedConsentVersion !== null && lookup.onRevokeConsent && (
        <div className="mt-auto flex items-center justify-between border-t border-[var(--reader-border)] pt-3 text-[0.6875rem] text-[var(--reader-muted)]">
          <span>AI lookups are on</span>
          <button
            type="button"
            onClick={lookup.onRevokeConsent}
            className="cursor-pointer border-0 bg-transparent p-0 text-[0.6875rem] text-[var(--reader-muted)] underline-offset-2 hover:text-[var(--reader-ink)] hover:underline"
          >
            Turn off
          </button>
        </div>
      )}
    </div>
  );
}

export function ReaderLookupSidebar({
  open,
  activeTab,
  onChangeTab,
  onClose,
  showLookupTab,
  showAnnotationsTab,
  showReviewTab,
  showCatchUpTab = false,
  lookup,
  annotationsContent,
  reviewContent,
  catchUpContent,
  className,
  themeVars,
}: ReaderLookupSidebarProps) {
  if (!open) {
    return null;
  }

  return (
    <aside
      aria-label={
        activeTab === "lookup"
          ? "Lookup sidebar"
          : activeTab === "annotations"
            ? "Annotations sidebar"
            : activeTab === "catchup"
              ? "Catch-up sidebar"
              : "Book review sidebar"
      }
      className={cn(
        "flex h-full min-h-0 flex-col bg-[var(--reader-canvas)] text-[var(--reader-ink)]",
        className,
      )}
    >
      <header className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--reader-border)] px-2.5 py-2 sm:gap-2 sm:px-3 sm:py-2.5">
        <ToggleGroup
          type="single"
          aria-label="Sidebar panels"
          value={activeTab}
          onValueChange={(value) => {
            if (value) {
              onChangeTab(value as ReaderSidebarTab);
            }
          }}
          className="min-w-0 gap-1 bg-transparent p-0"
        >
          {showLookupTab && (
            <ToggleGroupItem
              value="lookup"
              className="h-8 rounded-[9px] px-2 text-[0.75rem] text-[var(--reader-muted)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] focus-visible:outline-[var(--reader-accent)] data-[state=on]:bg-[var(--reader-accent-soft)] data-[state=on]:text-[var(--reader-accent)] [@media(pointer:coarse)]:min-h-10 sm:px-2.5"
            >
              <Sparkles className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>Lookup</span>
            </ToggleGroupItem>
          )}
          {showAnnotationsTab && (
            <ToggleGroupItem
              value="annotations"
              className="h-8 rounded-[9px] px-2 text-[0.75rem] text-[var(--reader-muted)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] focus-visible:outline-[var(--reader-accent)] data-[state=on]:bg-[var(--reader-accent-soft)] data-[state=on]:text-[var(--reader-accent)] [@media(pointer:coarse)]:min-h-10 sm:px-2.5"
            >
              <Highlighter className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>Notes</span>
            </ToggleGroupItem>
          )}
          {showReviewTab && (
            <ToggleGroupItem
              value="review"
              className="h-8 rounded-[9px] px-2 text-[0.75rem] text-[var(--reader-muted)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] focus-visible:outline-[var(--reader-accent)] data-[state=on]:bg-[var(--reader-accent-soft)] data-[state=on]:text-[var(--reader-accent)] [@media(pointer:coarse)]:min-h-10 sm:px-2.5"
            >
              <Star className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>Review</span>
            </ToggleGroupItem>
          )}
          {showCatchUpTab && (
            <ToggleGroupItem
              value="catchup"
              className="h-8 rounded-[9px] px-2 text-[0.75rem] text-[var(--reader-muted)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] focus-visible:outline-[var(--reader-accent)] data-[state=on]:bg-[var(--reader-accent-soft)] data-[state=on]:text-[var(--reader-accent)] [@media(pointer:coarse)]:min-h-10 sm:px-2.5"
            >
              <ShieldCheck className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>Catch-up</span>
            </ToggleGroupItem>
          )}
        </ToggleGroup>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Close sidebar"
          onClick={onClose}
          className={cn(
            "size-8 shrink-0 rounded-[9px] text-[var(--reader-muted)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)]",
            READER_TOUCH_HIT_TARGET_CLASS,
          )}
        >
          <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </Button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-4 sm:pb-[max(1rem,env(safe-area-inset-bottom))]">
        {activeTab === "lookup" && lookup ? (
          <ReaderLookupPanelBody lookup={lookup} themeVars={themeVars} />
        ) : activeTab === "annotations" ? (
          annotationsContent
        ) : activeTab === "review" ? (
          reviewContent
        ) : activeTab === "catchup" ? (
          catchUpContent
        ) : null}
      </div>
    </aside>
  );
}
