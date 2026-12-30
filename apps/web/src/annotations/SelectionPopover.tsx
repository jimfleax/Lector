import type { AiResponseData, AiTask, HighlightColor } from "@lector/contracts";
import type { SelectionViewportRect } from "@lector/reader-core";
import {
  BookmarkPlus,
  Check,
  Copy,
  FileText,
  Languages,
  Maximize2,
  MessageSquarePlus,
  MoreHorizontal,
  Share2,
  ShieldOff,
  Sparkles,
  Trash2,
  Volume2,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useId, useState } from "react";
import type { AiStructuredError } from "../ai/api.js";
import { TRANSLATE_LANGUAGE_OPTIONS, truncateSelectionQuote } from "../ai/auto-lookup.js";
import type { PendingAiConsent } from "../ai/useAi.js";
import { Button } from "../components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.js";
import { NEO_SWISS_EASE } from "../components/ui/motion-primitives.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.js";
import { Separator } from "../components/ui/separator.js";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../components/ui/tooltip.js";
import { cn } from "../lib/utils.js";
import {
  AiConsentCard,
  AiErrorCard,
  AiLoadingSkeleton,
  AiProseContent,
  AiSourceIndicator,
  LOOKUP_TASKS,
} from "../reader/ReaderLookupSidebar.js";
import { SpeakButton } from "../tts/SpeakButton.js";
import type { ReaderThemeCssProperties } from "../reader/reader-themes.js";
import type { QuoteCardPayload } from "./quote-card-renderer.js";

export type SelectableHighlightColor = Exclude<HighlightColor, "none">;

export const SELECTABLE_HIGHLIGHT_COLORS: readonly SelectableHighlightColor[] = [
  "yellow",
  "green",
  "blue",
  "pink",
  "purple",
];

export const HIGHLIGHT_COLOR_STYLES: Record<
  SelectableHighlightColor,
  { readonly dot: string; readonly quoteBorder: string; readonly ring: string }
> = {
  yellow: {
    dot: "bg-amber-400 dark:bg-amber-300",
    quoteBorder: "border-l-amber-400/75 dark:border-l-amber-300/65",
    ring: "hover:ring-amber-400/40 dark:hover:ring-amber-300/40",
  },
  green: {
    dot: "bg-emerald-500 dark:bg-emerald-400",
    quoteBorder: "border-l-emerald-500/70 dark:border-l-emerald-400/65",
    ring: "hover:ring-emerald-500/35 dark:hover:ring-emerald-400/35",
  },
  blue: {
    dot: "bg-sky-500 dark:bg-sky-400",
    quoteBorder: "border-l-sky-500/70 dark:border-l-sky-400/65",
    ring: "hover:ring-sky-500/35 dark:hover:ring-sky-400/35",
  },
  pink: {
    dot: "bg-rose-400 dark:bg-rose-300",
    quoteBorder: "border-l-rose-400/75 dark:border-l-rose-300/65",
    ring: "hover:ring-rose-400/40 dark:hover:ring-rose-300/40",
  },
  purple: {
    dot: "bg-violet-500 dark:bg-violet-400",
    quoteBorder: "border-l-violet-500/70 dark:border-l-violet-400/65",
    ring: "hover:ring-violet-500/35 dark:hover:ring-violet-400/35",
  },
};

export interface FloatingStripPosition {
  readonly top: number;
  readonly left: number;
  readonly placement: "above" | "below";
}

/**
 * Computes a viewport-clamped floating position anchored above a selection rect
 * (flipping below when close to the top edge).
 */
export function computeFloatingStripPosition(
  rect: SelectionViewportRect,
  viewportWidth: number,
  viewportHeight: number,
  stripWidth = 440,
  stripHeight = 46,
  margin = 12,
  gap = 10,
): FloatingStripPosition {
  const effectiveWidth = Math.min(stripWidth, Math.max(200, viewportWidth - margin * 2));
  const centerX = rect.left + rect.width / 2;
  const rawLeft = centerX - effectiveWidth / 2;
  const maxLeft = Math.max(margin, viewportWidth - effectiveWidth - margin);
  const left = Math.max(margin, Math.min(rawLeft, maxLeft));

  const aboveTop = rect.top - stripHeight - gap;
  const belowTop = rect.top + rect.height + gap;
  const fitsAbove = aboveTop >= margin;
  const maxTop = Math.max(margin, viewportHeight - stripHeight - margin);
  if (fitsAbove) {
    return { top: Math.min(aboveTop, maxTop), left, placement: "above" };
  }
  return { top: Math.max(margin, Math.min(belowTop, maxTop)), left, placement: "below" };
}

export interface FloatingLookupPositionInput {
  readonly rect: SelectionViewportRect;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly expanded: boolean;
  readonly measuredHeight?: number | undefined;
  readonly lockedPlacement?: "above" | "below" | undefined;
  readonly margin?: number | undefined;
  readonly gap?: number | undefined;
}

export interface FloatingLookupPosition {
  readonly top: number;
  readonly left: number;
  readonly placement: "above" | "below";
  readonly arrowLeft: number;
  readonly maxBodyHeight: number;
  readonly effectiveWidth: number;
}

const COMPACT_CAPSULE_WIDTH = 200;
const EXPANDED_CARD_WIDTH = 360;
const COMPACT_FALLBACK_HEIGHT = 38;
const EXPANDED_FALLBACK_HEIGHT = 260;
const EXPANDED_CHROME_HEIGHT = 124;

/**
 * Computes viewport-clamped position, caret offset, placement direction, and
 * safe scrollable body height for the compact/expanded Selection Lookup Popover.
 */
export function computeFloatingLookupPosition(
  input: FloatingLookupPositionInput,
): FloatingLookupPosition {
  const {
    rect,
    viewportWidth,
    viewportHeight,
    expanded,
    measuredHeight,
    lockedPlacement,
    margin = 12,
    gap = 10,
  } = input;

  const isMobile = viewportWidth < 640;
  const desiredWidth = expanded ? EXPANDED_CARD_WIDTH : COMPACT_CAPSULE_WIDTH;
  const effectiveWidth = Math.min(desiredWidth, Math.max(168, viewportWidth - margin * 2));
  const targetHeight =
    measuredHeight !== undefined && measuredHeight > 0
      ? measuredHeight
      : expanded
        ? EXPANDED_FALLBACK_HEIGHT
        : COMPACT_FALLBACK_HEIGHT;

  const spaceAbove = Math.max(0, rect.top - margin - gap);
  const spaceBelow = Math.max(0, viewportHeight - (rect.top + rect.height) - margin - gap);

  let placement: "above" | "below";
  if (lockedPlacement) {
    placement = lockedPlacement;
  } else if (expanded) {
    const comfortBelow = Math.min(targetHeight, 260);
    if (spaceBelow >= comfortBelow || spaceBelow >= spaceAbove) {
      placement = "below";
    } else {
      placement = "above";
    }
  } else {
    placement = spaceAbove >= targetHeight ? "above" : "below";
  }

  const availableSpace = placement === "below" ? spaceBelow : spaceAbove;
  const desktopBodyCap = 280;
  const mobileBodyCap = Math.max(140, Math.min(260, Math.floor(viewportHeight * 0.38)));
  const bodyCap = isMobile ? mobileBodyCap : desktopBodyCap;
  const maxBodyHeight = Math.max(
    110,
    Math.min(bodyCap, Math.floor(availableSpace - EXPANDED_CHROME_HEIGHT)),
  );

  const effectiveHeight = expanded
    ? Math.min(targetHeight, Math.max(EXPANDED_CHROME_HEIGHT + 110, availableSpace))
    : targetHeight;

  const rawTop =
    placement === "below" ? rect.top + rect.height + gap : rect.top - effectiveHeight - gap;
  const maxTop = Math.max(margin, viewportHeight - effectiveHeight - margin);
  const top = Math.max(margin, Math.min(rawTop, maxTop));

  const centerX = rect.left + rect.width / 2;
  const rawLeft = centerX - effectiveWidth / 2;
  const maxLeft = Math.max(margin, viewportWidth - effectiveWidth - margin);
  const left = Math.max(margin, Math.min(rawLeft, maxLeft));

  const minArrow = Math.min(22, effectiveWidth / 2);
  const arrowLeft = Math.max(minArrow, Math.min(centerX - left, effectiveWidth - minArrow));

  return { top, left, placement, arrowLeft, maxBodyHeight, effectiveWidth };
}

export interface SelectionPopoverLookupProps {
  readonly expanded: boolean;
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
  readonly onExpandToPanel?: (() => void) | undefined;
  readonly onSaveWordWithDef?: ((aiDefinition?: string) => void) | undefined;
  readonly onCopyOutput?: ((text: string) => void) | undefined;
  readonly isSpeaking?: boolean | undefined;
  readonly onSpeak?: (() => void) | undefined;
}

export interface SelectionPopoverProps {
  readonly selectedText?: string | undefined;
  readonly activeColor?: SelectableHighlightColor | undefined;
  readonly defaultAiTask?: AiTask | undefined;
  readonly placement?: "above" | "below" | undefined;
  readonly arrowLeft?: number | undefined;
  readonly maxBodyHeight?: number | undefined;
  readonly disabled?: boolean | undefined;
  readonly aiBusy?: boolean | undefined;
  readonly showAnnotations?: boolean | undefined;
  readonly showVocabulary?: boolean | undefined;
  readonly themeVars?: ReaderThemeCssProperties | undefined;
  readonly lookup?: SelectionPopoverLookupProps | undefined;
  readonly isSpeaking?: boolean | undefined;
  readonly onHighlight: (color: SelectableHighlightColor) => void;
  readonly onDelete?: (() => void) | undefined;
  readonly onAddNote: () => void;
  readonly onSaveWord: () => void;
  readonly onSpeak?: (() => void) | undefined;
  readonly onDefine?: (() => void) | undefined;
  readonly onExplain?: (() => void) | undefined;
  readonly onTranslate?: (() => void) | undefined;
  readonly onSummarize?: (() => void) | undefined;
  readonly onExpandToPanel?: (() => void) | undefined;
  readonly onCopy?: (() => void) | undefined;
  readonly onShareQuote?: ((payload: QuoteCardPayload) => void) | undefined;
}

function getTaskActionLabel(task: AiTask): string {
  switch (task) {
    case "explain":
      return "Explain";
    case "translate":
      return "Translate";
    case "summarize":
      return "Summarize";
    default:
      return "Define";
  }
}

export function SelectionPopover(props: SelectionPopoverProps) {
  const {
    selectedText,
    activeColor,
    defaultAiTask = "define",
    placement = "below",
    arrowLeft,
    maxBodyHeight = 260,
    disabled = false,
    aiBusy = false,
    showAnnotations = true,
    showVocabulary = true,
    themeVars,
    lookup,
    isSpeaking = false,
    onHighlight,
    onDelete,
    onAddNote,
    onSaveWord,
    onSpeak,
    onDefine,
    onExplain,
    onTranslate,
    onSummarize,
    onExpandToPanel,
    onCopy,
    onShareQuote,
  } = props;

  const taskPillId = useId();
  const [copiedOutput, setCopiedOutput] = useState(false);

  const isExpanded = Boolean(lookup?.expanded);
  const effectiveExpand = lookup?.onExpandToPanel ?? onExpandToPanel;
  const effectiveSpeak = lookup?.onSpeak ?? onSpeak;
  const effectiveSpeaking = Boolean(lookup?.isSpeaking ?? isSpeaking);
  const isHighlightEdit = onDelete !== undefined;

  const primaryTask =
    defaultAiTask === "explain"
      ? "explain"
      : defaultAiTask === "summarize"
        ? "summarize"
        : "define";
  const primaryHandler =
    primaryTask === "explain"
      ? (onExplain ?? onDefine)
      : primaryTask === "summarize"
        ? (onSummarize ?? onExplain ?? onDefine)
        : (onDefine ?? onExplain);
  const showPrimaryAiButton = !isExpanded && !isHighlightEdit && primaryHandler !== undefined;

  const rawTaskMenuItems: ReadonlyArray<{
    readonly id: AiTask;
    readonly label: string;
    readonly handler: (() => void) | undefined;
  }> = [
    { id: "define", label: "Define", handler: onDefine },
    { id: "explain", label: "Explain", handler: onExplain },
    { id: "translate", label: "Translate", handler: onTranslate },
    { id: "summarize", label: "Summarize", handler: onSummarize },
  ];
  const taskMenuItems = rawTaskMenuItems.filter((item) => {
    if (item.handler === undefined) {
      return false;
    }
    if (isExpanded) {
      return false;
    }
    if (showPrimaryAiButton && item.id === primaryTask) {
      return false;
    }
    return true;
  });

  const hasGroupOne =
    showAnnotations ||
    (showVocabulary && !isExpanded) ||
    onCopy !== undefined ||
    (!isExpanded && effectiveSpeak !== undefined);
  const hasGroupTwo = taskMenuItems.length > 0;
  const hasGroupThree = !isExpanded && effectiveExpand !== undefined;
  const hasGroupFour = lookup !== undefined;
  const hasOverflowActions = hasGroupOne || hasGroupTwo || hasGroupThree || hasGroupFour;

  const hasLookupResult = lookup?.result !== undefined && lookup.result !== null;
  const activeResultMatchesTask =
    lookup?.result !== null &&
    lookup?.result !== undefined &&
    lookup.result.task === lookup.activeTask;

  const bodyStateKey = lookup
    ? lookup.loading
      ? "loading"
      : lookup.pendingConsent !== null
        ? "consent"
        : lookup.error !== null
          ? "error"
          : lookup.result !== null
            ? `result-${lookup.result.requestId}`
            : "empty"
    : "none";

  const handleCopyOutput = () => {
    if (!lookup?.result) {
      return;
    }
    const text = lookup.result.outputText;
    if (lookup.onCopyOutput) {
      lookup.onCopyOutput(text);
    } else if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedOutput(true);
    setTimeout(() => setCopiedOutput(false), 1600);
  };

  const actionBar = (
    <div
      role="toolbar"
      aria-label="Selection actions"
      className={cn(
        "flex h-[38px] items-center gap-0.5 pointer-coarse:min-h-[42px]",
        isExpanded ? "justify-between px-2" : "px-1.5",
      )}
    >
      {showAnnotations && (
        <div className="flex items-center gap-0.5">
          {SELECTABLE_HIGHLIGHT_COLORS.map((color) => {
            const swatch = HIGHLIGHT_COLOR_STYLES[color];
            const isActive = activeColor === color;
            return (
              <button
                key={color}
                type="button"
                disabled={disabled}
                aria-label={`Highlight ${color}`}
                aria-pressed={activeColor !== undefined ? isActive : undefined}
                data-color={color}
                data-active={isActive ? "true" : undefined}
                onClick={() => onHighlight(color)}
                className={cn(
                  "relative inline-flex size-6 cursor-pointer items-center justify-center rounded-full border-0 transition-[background-color,transform,box-shadow] duration-150 pointer-coarse:size-8 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--reader-accent,var(--ns-accent))] disabled:pointer-events-none disabled:opacity-45",
                  isActive
                    ? "scale-105 bg-[var(--reader-surface,var(--surface-hover))] ring-2 ring-[var(--reader-accent,var(--ns-accent))]"
                    : `bg-transparent hover:scale-110 hover:bg-[var(--reader-surface,var(--surface-hover))] hover:ring-2 ${swatch.ring}`,
                )}
              >
                <span aria-hidden="true" className={cn("size-3 rounded-full", swatch.dot)} />
                <span className="sr-only">{color}</span>
              </button>
            );
          })}

          {isHighlightEdit && onDelete !== undefined && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={disabled}
                  aria-label="Remove highlight"
                  onClick={onDelete}
                  className="ml-0.5 size-7 rounded-full text-[var(--reader-muted,var(--muted-foreground))] hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive)] pointer-coarse:size-9"
                >
                  <Trash2 aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
                </Button>
              </TooltipTrigger>
              <TooltipContent side={placement === "above" ? "top" : "bottom"}>
                Remove highlight
              </TooltipContent>
            </Tooltip>
          )}
        </div>
      )}

      <div className="flex items-center gap-0.5">
        {!isExpanded && showAnnotations && (
          <Separator
            orientation="vertical"
            className="mx-1 h-4 bg-[var(--reader-border,var(--border))]"
          />
        )}

        {showPrimaryAiButton && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={aiBusy}
                aria-label={getTaskActionLabel(primaryTask)}
                onClick={primaryHandler}
                className="size-7 rounded-full text-[var(--reader-accent,var(--ns-accent))] hover:bg-[var(--reader-accent-soft,var(--surface-hover))] pointer-coarse:size-9"
              >
                <Sparkles aria-hidden="true" className="size-3.5" strokeWidth={1.85} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side={placement === "above" ? "top" : "bottom"}>
              {getTaskActionLabel(primaryTask)}
            </TooltipContent>
          </Tooltip>
        )}

        {onShareQuote !== undefined && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={disabled}
                aria-label="Share quote card"
                onClick={() => onShareQuote({ text: selectedText ?? "" })}
                className="size-7 rounded-full text-[var(--reader-muted,var(--muted-foreground))] hover:bg-[var(--reader-surface,var(--surface-hover))] hover:text-[var(--reader-ink,var(--popover-foreground))] pointer-coarse:size-9"
              >
                <Share2 aria-hidden="true" className="size-3.5" strokeWidth={1.85} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side={placement === "above" ? "top" : "bottom"}>
              Share quote card
            </TooltipContent>
          </Tooltip>
        )}

        {hasOverflowActions && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="More selection actions"
                className="size-7 rounded-full text-[var(--reader-muted,var(--muted-foreground))] hover:bg-[var(--reader-surface,var(--surface-hover))] hover:text-[var(--reader-ink,var(--popover-foreground))] pointer-coarse:size-9"
              >
                <MoreHorizontal aria-hidden="true" className="size-3.5" strokeWidth={1.85} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              sideOffset={8}
              style={themeVars}
              className="min-w-48 border-[var(--reader-border,var(--border))] bg-[var(--reader-canvas,var(--popover))] text-[var(--reader-ink,var(--popover-foreground))]"
            >
              {showAnnotations && (
                <DropdownMenuItem
                  disabled={disabled}
                  onSelect={onAddNote}
                  className="text-[var(--reader-ink,var(--popover-foreground))] data-[highlighted]:bg-[var(--reader-surface,var(--surface-hover))]"
                >
                  <MessageSquarePlus aria-hidden="true" className="size-3.5 opacity-80" />
                  <span>Add note</span>
                </DropdownMenuItem>
              )}
              {showVocabulary && !isExpanded && (
                <DropdownMenuItem
                  disabled={disabled}
                  onSelect={onSaveWord}
                  className="text-[var(--reader-ink,var(--popover-foreground))] data-[highlighted]:bg-[var(--reader-surface,var(--surface-hover))]"
                >
                  <BookmarkPlus aria-hidden="true" className="size-3.5 opacity-80" />
                  <span>Save word</span>
                </DropdownMenuItem>
              )}
              {!isExpanded && effectiveSpeak !== undefined && (
                <DropdownMenuItem
                  onSelect={effectiveSpeak}
                  className="text-[var(--reader-ink,var(--popover-foreground))] data-[highlighted]:bg-[var(--reader-surface,var(--surface-hover))]"
                >
                  <Volume2 aria-hidden="true" className="size-3.5 opacity-80" />
                  <span>{effectiveSpeaking ? "Stop listening" : "Listen"}</span>
                </DropdownMenuItem>
              )}
              {onCopy !== undefined && (
                <DropdownMenuItem
                  onSelect={onCopy}
                  className="text-[var(--reader-ink,var(--popover-foreground))] data-[highlighted]:bg-[var(--reader-surface,var(--surface-hover))]"
                >
                  <Copy aria-hidden="true" className="size-3.5 opacity-80" />
                  <span>Copy</span>
                </DropdownMenuItem>
              )}

              {hasGroupOne && hasGroupTwo && (
                <DropdownMenuSeparator className="bg-[var(--reader-border,var(--border))]" />
              )}

              {taskMenuItems.map((item) => (
                <DropdownMenuItem
                  key={item.id}
                  disabled={aiBusy}
                  onSelect={item.handler}
                  className="text-[var(--reader-ink,var(--popover-foreground))] data-[highlighted]:bg-[var(--reader-surface,var(--surface-hover))]"
                >
                  {item.id === "translate" ? (
                    <Languages aria-hidden="true" className="size-3.5 opacity-80" />
                  ) : item.id === "summarize" ? (
                    <FileText aria-hidden="true" className="size-3.5 opacity-80" />
                  ) : (
                    <Sparkles aria-hidden="true" className="size-3.5 opacity-80" />
                  )}
                  <span>{item.label}</span>
                </DropdownMenuItem>
              ))}

              {hasGroupThree && (
                <>
                  {(hasGroupOne || hasGroupTwo) && (
                    <DropdownMenuSeparator className="bg-[var(--reader-border,var(--border))]" />
                  )}
                  <DropdownMenuItem
                    onSelect={effectiveExpand}
                    className="text-[var(--reader-ink,var(--popover-foreground))] data-[highlighted]:bg-[var(--reader-surface,var(--surface-hover))]"
                  >
                    <Maximize2 aria-hidden="true" className="size-3.5 opacity-80" />
                    <span>Open in panel</span>
                  </DropdownMenuItem>
                </>
              )}

              {lookup !== undefined && (
                <>
                  {(hasGroupOne || hasGroupTwo || hasGroupThree) && (
                    <DropdownMenuSeparator className="bg-[var(--reader-border,var(--border))]" />
                  )}
                  <DropdownMenuCheckboxItem
                    checked={lookup.autoLookup}
                    onCheckedChange={(checked) => lookup.onChangeAutoLookup(Boolean(checked))}
                    className="text-[var(--reader-ink,var(--popover-foreground))] data-[highlighted]:bg-[var(--reader-surface,var(--surface-hover))]"
                  >
                    <span>Auto-lookup on select</span>
                  </DropdownMenuCheckboxItem>
                  {lookup.acceptedConsentVersion !== null && lookup.onRevokeConsent && (
                    <DropdownMenuItem
                      onSelect={lookup.onRevokeConsent}
                      className="text-[var(--reader-muted,var(--muted-foreground))] data-[highlighted]:bg-[var(--reader-surface,var(--surface-hover))] data-[highlighted]:text-[var(--reader-ink,var(--popover-foreground))]"
                    >
                      <ShieldOff aria-hidden="true" className="size-3.5 opacity-80" />
                      <span>Turn off AI lookups</span>
                    </DropdownMenuItem>
                  )}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {isExpanded && effectiveExpand && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Open in panel"
                onClick={effectiveExpand}
                className="size-7 rounded-full text-[var(--reader-muted,var(--muted-foreground))] hover:bg-[var(--reader-surface,var(--surface-hover))] hover:text-[var(--reader-ink,var(--popover-foreground))] pointer-coarse:size-9"
              >
                <Maximize2 aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side={placement === "above" ? "top" : "bottom"}>
              Open in panel
            </TooltipContent>
          </Tooltip>
        )}
      </div>
    </div>
  );

  const lookupBody = lookup ? (
    <AnimatePresence initial={false}>
      {isExpanded && (
        <motion.div
          key="lookup-body"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.2, ease: NEO_SWISS_EASE }}
          className="overflow-hidden"
        >
          <div
            className={cn(
              "flex flex-col gap-2.5 px-3 py-2.5",
              placement === "below"
                ? "border-t border-[var(--reader-border,var(--border))]"
                : "border-b border-[var(--reader-border,var(--border))]",
            )}
          >
            {/* Compact sliding task switcher */}
            <div
              role="tablist"
              aria-label="Lookup mode"
              className="relative flex items-center gap-0.5 rounded-[10px] bg-[var(--reader-surface,var(--surface-soft))] p-0.5"
            >
              {LOOKUP_TASKS.map((task) => {
                const active = lookup.activeTask === task.id;
                return (
                  <button
                    key={task.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    disabled={lookup.loading}
                    onClick={() => lookup.onSelectTask(task.id)}
                    className={cn(
                      "relative z-10 flex-1 cursor-pointer rounded-[8px] border-0 bg-transparent px-1.5 py-1 text-[0.75rem] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[var(--reader-accent,var(--ns-accent))] disabled:pointer-events-none disabled:opacity-50 pointer-coarse:min-h-9",
                      active
                        ? "text-[var(--reader-accent,var(--ns-accent))]"
                        : "text-[var(--reader-muted,var(--muted-foreground))] hover:text-[var(--reader-ink,var(--popover-foreground))]",
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId={taskPillId}
                        transition={{ type: "spring", stiffness: 500, damping: 36 }}
                        className="absolute inset-0 -z-10 rounded-[8px] bg-[var(--reader-accent-soft,var(--surface-hover))]"
                      />
                    )}
                    <span className="hidden sm:inline">{task.label}</span>
                    <span className="sm:hidden">{task.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            {/* Selected excerpt + speaker button (+ translate picker / cache badge) */}
            {(effectiveSpeak !== undefined ||
              lookup.activeTask === "translate" ||
              (hasLookupResult &&
                lookup !== undefined &&
                lookup.pendingConsent === null &&
                !lookup.loading)) && (
              <div className="flex items-center justify-between gap-2">
                {lookup.activeTask === "translate" ? (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[0.6875rem] font-medium text-[var(--reader-muted,var(--muted-foreground))]">
                      To
                    </span>
                    <Select
                      value={lookup.translateLanguage}
                      disabled={lookup.loading}
                      onValueChange={lookup.onChangeTranslateLanguage}
                    >
                      <SelectTrigger
                        aria-label="Translate to"
                        className="h-7 w-auto min-w-[6.75rem] rounded-[8px] border-[var(--reader-border,var(--border))] bg-[var(--reader-canvas,var(--background))] px-2 text-[0.75rem] text-[var(--reader-ink,var(--popover-foreground))]"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent
                        style={themeVars}
                        className="border-[var(--reader-border,var(--border))] bg-[var(--reader-canvas,var(--popover))] text-[var(--reader-ink,var(--popover-foreground))]"
                      >
                        {TRANSLATE_LANGUAGE_OPTIONS.map((opt) => (
                          <SelectItem key={opt.code} value={opt.code}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {effectiveSpeak && (
                      <SpeakButton
                        speaking={effectiveSpeaking}
                        label="Listen to selection"
                        tooltipSide="top"
                        onClick={effectiveSpeak}
                      />
                    )}
                  </div>
                ) : (
                  <div className="flex min-w-0 items-center gap-1">
                    {selectedText ? (
                      <span
                        title={selectedText}
                        className="truncate font-display text-[0.9375rem] italic text-[var(--reader-ink,var(--popover-foreground))]"
                      >
                        {truncateSelectionQuote(selectedText, 36)}
                      </span>
                    ) : (
                      <span className="text-[0.6875rem] font-semibold uppercase tracking-[0.06em] text-[var(--reader-muted,var(--muted-foreground))]">
                        {lookup.result?.task ?? lookup.activeTask}
                      </span>
                    )}
                    {effectiveSpeak && (
                      <SpeakButton
                        speaking={effectiveSpeaking}
                        label="Listen to selection"
                        tooltipSide="top"
                        onClick={effectiveSpeak}
                      />
                    )}
                  </div>
                )}
                {lookup.result && !lookup.loading && lookup.pendingConsent === null && (
                  <AiSourceIndicator result={lookup.result} />
                )}
              </div>
            )}

            {/* Dynamic lookup state body */}
            <div
              className="lector-lookup-scroll overflow-y-auto overscroll-contain pr-0.5"
              style={{ maxHeight: `${maxBodyHeight}px` }}
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={bodyStateKey}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -2 }}
                  transition={{ duration: 0.16, ease: NEO_SWISS_EASE }}
                >
                  {lookup.loading ? (
                    <AiLoadingSkeleton
                      activeTask={lookup.activeTask}
                      streamingText={lookup.streamingText}
                      compact
                      onCancel={lookup.onCancelLoading}
                    />
                  ) : lookup.pendingConsent !== null ? (
                    <AiConsentCard
                      pendingConsent={lookup.pendingConsent}
                      compact
                      onConfirm={lookup.onConfirmConsent}
                      onCancel={lookup.onCancelConsent}
                    />
                  ) : lookup.error !== null ? (
                    <AiErrorCard error={lookup.error} compact onRetry={lookup.onRetry} />
                  ) : lookup.result !== null ? (
                    <div
                      className={cn(
                        "rounded-[12px] bg-[var(--reader-surface,var(--surface-soft))] p-3",
                        !activeResultMatchesTask && "opacity-75",
                      )}
                    >
                      <AiProseContent text={lookup.result.outputText} compact />
                    </div>
                  ) : null}
                </motion.div>
              </AnimatePresence>
            </div>

            {/* Quiet footer (quota + Copy + Save word with AI definition) */}
            {lookup.result !== null && !lookup.loading && lookup.pendingConsent === null && (
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-[0.6875rem] tabular-nums text-[var(--reader-muted,var(--muted-foreground))]">
                  {lookup.result.remainingDailyForTask !== undefined
                    ? `${lookup.result.remainingDailyForTask} left today`
                    : "Based on this passage"}
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleCopyOutput}
                    className="h-7 gap-1 rounded-[8px] px-2 text-[0.75rem] text-[var(--reader-muted,var(--muted-foreground))] hover:bg-[var(--reader-surface,var(--surface-hover))] hover:text-[var(--reader-ink,var(--popover-foreground))] pointer-coarse:min-h-9"
                  >
                    {copiedOutput ? (
                      <Check className="size-3" strokeWidth={1.85} aria-hidden="true" />
                    ) : (
                      <Copy className="size-3" strokeWidth={1.85} aria-hidden="true" />
                    )}
                    <span>{copiedOutput ? "Copied" : "Copy"}</span>
                  </Button>
                  {showVocabulary && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        const aiDef =
                          lookup.result?.task === "define" ? lookup.result.outputText : undefined;
                        if (lookup.onSaveWordWithDef) {
                          lookup.onSaveWordWithDef(aiDef);
                        } else {
                          onSaveWord();
                        }
                      }}
                      className="h-7 gap-1 rounded-[8px] px-2.5 text-[0.75rem] pointer-coarse:min-h-9"
                    >
                      <BookmarkPlus className="size-3" strokeWidth={1.85} aria-hidden="true" />
                      <span>Save word</span>
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  ) : null;

  return (
    <TooltipProvider delayDuration={350}>
      <div
        className={cn(
          "lector-lookup-popover relative border border-[var(--reader-border,var(--border))] bg-[var(--reader-canvas,var(--popover))] font-sans text-[var(--reader-ink,var(--popover-foreground))] backdrop-blur-md transition-[border-radius,width] duration-200",
          isExpanded
            ? "w-[min(360px,calc(100vw-24px))] rounded-[16px]"
            : "inline-flex w-fit max-w-[calc(100vw-24px)] rounded-full",
        )}
      >
        {isExpanded && placement === "above" ? (
          <>
            {lookupBody}
            {actionBar}
          </>
        ) : (
          <>
            {actionBar}
            {lookupBody}
          </>
        )}

        {arrowLeft !== undefined && (
          <span
            aria-hidden="true"
            style={{ left: `${arrowLeft}px` }}
            className={cn(
              "pointer-events-none absolute size-2.5 -translate-x-1/2 rotate-45 bg-[var(--reader-canvas,var(--popover))]",
              placement === "below"
                ? "-top-[5.5px] border-t border-l border-[var(--reader-border,var(--border))]"
                : "-bottom-[5.5px] border-r border-b border-[var(--reader-border,var(--border))]",
            )}
          />
        )}
      </div>
    </TooltipProvider>
  );
}
