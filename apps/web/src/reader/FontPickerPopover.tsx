import { sanitizeFontFamily } from "@lector/reader-core";
import { Check, Loader2, Search, Trash2, Type, WifiOff, X } from "lucide-react";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";
import { Input } from "@/components/ui/input.js";
import { Separator } from "@/components/ui/separator.js";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group.js";
import { cn } from "@/lib/utils.js";
import {
  ResponsiveReaderPopover,
  type ResponsiveReaderPopoverMode,
} from "./ResponsiveReaderPopover.js";
import { BUNDLED_DEFAULT_FONT, type FontCatalogEntry } from "./font-catalog-service.js";
import { READER_TOUCH_HIT_TARGET_CLASS } from "./reader-ui-constants.js";
import type { ReaderThemeCssProperties } from "../theme/reader-theme-types.js";
import {
  type FontCategoryFilter,
  type UseReaderFontsResult,
  useReaderFonts,
} from "./useReaderFonts.js";

const CATEGORY_OPTIONS: readonly { readonly id: FontCategoryFilter; readonly label: string }[] = [
  { id: "all", label: "All" },
  { id: "serif", label: "Serif" },
  { id: "sans-serif", label: "Sans" },
  { id: "display", label: "Display" },
  { id: "handwriting", label: "Hand" },
  { id: "monospace", label: "Mono" },
  { id: "downloaded", label: "Downloaded" },
];

const PREVIEW_SIZES = [16, 18, 22] as const;

export interface FontPickerPanelProps {
  readonly fonts: UseReaderFontsResult;
  readonly onApplied?: () => void;
  readonly className?: string;
}

/**
 * Split-pane Neo-Swiss font browser and live prose preview.
 * Exported separately so it can be embedded in Popover, Sheet, or SSR tests.
 */
export function FontPickerPanel({ fonts, onApplied, className }: FontPickerPanelProps) {
  const [previewSize, setPreviewSize] = useState<(typeof PREVIEW_SIZES)[number]>(18);
  const [previewItalic, setPreviewItalic] = useState(false);
  const recommendedHeadingId = useId();
  const otherHeadingId = useId();
  const listboxRef = useRef<HTMLDivElement | null>(null);

  const safePreviewFamily = sanitizeFontFamily(fonts.previewReadyFamily);
  const previewFontCss = safePreviewFamily
    ? `"${safePreviewFamily}", var(--font-serif)`
    : "var(--font-serif)";

  const isPreviewApplied = fonts.selectedFont.id === fonts.previewFont.id;
  const isDefaultSelected = fonts.selectedFont.id === BUNDLED_DEFAULT_FONT.id;

  const handleListboxKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const key = event.key;
    if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Home" && key !== "End") {
      return;
    }
    const container = listboxRef.current;
    if (!container) {
      return;
    }
    const options = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="option"]'));
    if (options.length === 0) {
      return;
    }
    const activeIndex = options.indexOf(document.activeElement as HTMLButtonElement);
    let nextIndex = 0;
    if (key === "ArrowDown") {
      nextIndex = activeIndex < 0 ? 0 : (activeIndex + 1) % options.length;
    } else if (key === "ArrowUp") {
      nextIndex = activeIndex <= 0 ? options.length - 1 : activeIndex - 1;
    } else if (key === "End") {
      nextIndex = options.length - 1;
    }
    event.preventDefault();
    options[nextIndex]?.focus();
  };

  const renderFontRow = (entry: FontCatalogEntry) => {
    const isSelected = fonts.previewFont.id === entry.id;
    const isApplied = fonts.selectedFont.id === entry.id;
    const isCached = fonts.cachedFontIds.has(entry.id);
    const canRemove = isCached && entry.id !== BUNDLED_DEFAULT_FONT.id;

    return (
      <div
        key={entry.id}
        role="presentation"
        className={cn(
          "flex items-center gap-1.5 rounded-[10px] px-2.5 py-1.5 transition-colors",
          isSelected
            ? "bg-[var(--sidebar-active)] text-[var(--sidebar-active-fg)]"
            : "hover:bg-[var(--surface-hover)]",
        )}
      >
        <button
          type="button"
          role="option"
          aria-selected={isSelected}
          tabIndex={isSelected ? 0 : -1}
          onClick={() => void fonts.selectForPreview(entry)}
          className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 border-0 bg-transparent p-0 text-left text-inherit outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)] [@media(pointer:coarse)]:min-h-10"
        >
          <span className="truncate text-[0.8125rem] font-medium">{entry.family}</span>
          <span className="flex shrink-0 items-center gap-1.5">
            <span className="text-[0.6875rem] capitalize text-[var(--muted-foreground)]">
              {entry.category}
            </span>
            {isApplied ? (
              <Check
                className="size-3.5 text-[var(--ns-accent)]"
                strokeWidth={2}
                aria-hidden="true"
              />
            ) : isCached ? (
              <Badge variant="neutral" className="px-1.5 py-0 text-[0.625rem]">
                Saved
              </Badge>
            ) : null}
          </span>
        </button>
        {canRemove && (
          <button
            type="button"
            aria-label={`Remove saved font ${entry.family}`}
            onClick={() => void fonts.removeFont(entry.id)}
            className={cn(
              "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive)]",
              READER_TOUCH_HIT_TARGET_CLASS,
            )}
          >
            <Trash2 className="size-3" strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
      </div>
    );
  };

  return (
    <div
      className={cn(
        "flex flex-col gap-3 bg-[var(--reader-canvas,var(--popover))] font-sans text-[var(--reader-ink,var(--popover-foreground))]",
        className,
      )}
    >
      {fonts.offline && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-[10px] bg-[var(--warning-soft)] px-3 py-2 text-[0.75rem] font-medium text-[var(--warning)]"
        >
          <WifiOff className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span>You're offline — showing fonts saved on this device.</span>
        </div>
      )}

      {fonts.error && (
        <div
          role="alert"
          className="rounded-[10px] bg-[var(--destructive-soft)] px-3 py-2 text-[0.75rem] text-[var(--destructive)]"
        >
          {fonts.error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)]">
        {/* Left pane: search, filters, and font family list */}
        <div className="flex min-w-0 flex-col gap-2.5">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-[var(--muted-foreground)]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <Input
              aria-label="Search fonts"
              placeholder="Search fonts..."
              value={fonts.query}
              onChange={(event) => fonts.setQuery(event.target.value)}
              className={cn(
                "h-8.5 rounded-[10px] pl-8 text-[0.8125rem]",
                fonts.query.length > 0 && "pr-8",
              )}
            />
            {fonts.query.length > 0 && (
              <button
                type="button"
                aria-label="Clear font search"
                onClick={() => fonts.setQuery("")}
                className="absolute top-1/2 right-2 flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}
          </div>

          <ToggleGroup
            type="single"
            aria-label="Font categories"
            value={fonts.category}
            onValueChange={(value) => {
              if (value) {
                fonts.setCategory(value as FontCategoryFilter);
              }
            }}
            className="flex-wrap gap-1 bg-transparent p-0"
          >
            {CATEGORY_OPTIONS.map((option) => (
              <ToggleGroupItem
                key={option.id}
                value={option.id}
                className="rounded-full bg-[var(--surface-soft)] px-2.5 py-1 text-[0.7rem] [@media(pointer:coarse)]:min-h-10"
              >
                {option.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>

          {fonts.dyslexiaSuggestions.length > 0 && fonts.query.trim().length === 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[0.6875rem] font-medium text-[var(--muted-foreground)]">
                Dyslexia-friendly:
              </span>
              {fonts.dyslexiaSuggestions.map((suggestion) => (
                <button
                  key={suggestion.id}
                  type="button"
                  onClick={() => void fonts.selectForPreview(suggestion)}
                  className="cursor-pointer rounded-full border-0 bg-[var(--surface-soft)] px-2 py-0.5 text-[0.6875rem] font-medium text-[var(--ns-accent)] transition-colors hover:bg-[var(--sidebar-active)]"
                >
                  {suggestion.family}
                </button>
              ))}
            </div>
          )}

          <div
            ref={listboxRef}
            role="listbox"
            aria-label="Font families"
            onKeyDown={handleListboxKeyDown}
            className="flex max-h-[220px] min-h-[160px] flex-col gap-1 overflow-y-auto pr-1 sm:max-h-[260px]"
          >
            {fonts.catalogLoading && fonts.filteredFonts.length <= 1 ? (
              <div className="flex items-center justify-center gap-2 py-8 text-[0.8125rem] text-[var(--muted-foreground)]">
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                <span>Loading fonts…</span>
              </div>
            ) : fonts.recommendedFonts.length === 0 && fonts.otherFonts.length === 0 ? (
              <p className="m-0 py-8 text-center text-[0.8125rem] text-[var(--muted-foreground)]">
                No matching fonts.
              </p>
            ) : (
              <>
                {fonts.recommendedFonts.length > 0 && (
                  // biome-ignore lint/a11y/useSemanticElements: ARIA 1.2 listbox allows role="group" children, not fieldset
                  <div
                    role="group"
                    aria-labelledby={recommendedHeadingId}
                    className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0"
                  >
                    <div
                      id={recommendedHeadingId}
                      role="presentation"
                      className="px-2.5 pt-1 pb-0.5 text-[0.6875rem] font-semibold tracking-[0.04em] uppercase text-[var(--muted-foreground)]"
                    >
                      Recommended
                    </div>
                    {fonts.recommendedFonts.map(renderFontRow)}
                  </div>
                )}

                {fonts.otherFonts.length > 0 && (
                  // biome-ignore lint/a11y/useSemanticElements: ARIA 1.2 listbox allows role="group" children, not fieldset
                  <div
                    role="group"
                    aria-labelledby={fonts.recommendedFonts.length > 0 ? otherHeadingId : undefined}
                    className={cn(
                      "m-0 flex min-w-0 flex-col gap-1 border-0 p-0",
                      fonts.recommendedFonts.length > 0 && "mt-2",
                    )}
                  >
                    {fonts.recommendedFonts.length > 0 && (
                      <div
                        id={otherHeadingId}
                        role="presentation"
                        className="px-2.5 pt-1 pb-0.5 text-[0.6875rem] font-semibold tracking-[0.04em] uppercase text-[var(--muted-foreground)]"
                      >
                        Other fonts
                      </div>
                    )}
                    {fonts.otherFonts.map(renderFontRow)}
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        <Separator orientation="horizontal" className="md:hidden" />

        {/* Right pane: live prose preview + controls */}
        <div className="flex min-w-0 flex-col justify-between gap-3 rounded-[14px] bg-[var(--reader-surface,var(--surface-soft))] p-2.5 sm:p-3.5">
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="m-0 truncate text-[0.8125rem] font-semibold text-[var(--foreground)]">
                  {fonts.previewFont.family}
                </p>
                <p className="m-0 text-[0.6875rem] capitalize text-[var(--muted-foreground)]">
                  {fonts.previewFont.category}
                  {fonts.previewFont.id === BUNDLED_DEFAULT_FONT.id ? " · built in" : ""}
                </p>
              </div>
              {fonts.previewLoading && (
                <Loader2
                  className="size-3.5 shrink-0 animate-spin text-[var(--muted-foreground)]"
                  aria-label="Loading font preview"
                />
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <ToggleGroup
                type="single"
                aria-label="Preview size"
                value={String(previewSize)}
                onValueChange={(value) => {
                  const parsed = Number(value);
                  if (parsed === 16 || parsed === 18 || parsed === 22) {
                    setPreviewSize(parsed);
                  }
                }}
                className="rounded-[9px] bg-[var(--reader-canvas,var(--background))] p-0.5"
              >
                {PREVIEW_SIZES.map((size) => (
                  <ToggleGroupItem
                    key={size}
                    value={String(size)}
                    className="rounded-[7px] px-2 py-0.5 text-[0.75rem] tabular-nums [@media(pointer:coarse)]:min-h-9 [@media(pointer:coarse)]:min-w-9"
                  >
                    {size}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>

              <button
                type="button"
                aria-pressed={previewItalic}
                onClick={() => setPreviewItalic((prev) => !prev)}
                className={cn(
                  "cursor-pointer rounded-[9px] border-0 px-2.5 py-1 font-sans text-[0.75rem] font-medium italic transition-colors",
                  previewItalic
                    ? "bg-[var(--sidebar-active)] text-[var(--sidebar-active-fg)]"
                    : "bg-[var(--reader-canvas,var(--background))] text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
                )}
              >
                Italic
              </button>
            </div>

            <div
              className="rounded-[12px] bg-[var(--reader-canvas,var(--background))] p-2.5 text-[var(--foreground)] sm:p-3.5"
              style={{
                fontFamily: previewFontCss,
                fontSize: `${previewSize}px`,
                fontStyle: previewItalic ? "italic" : "normal",
                lineHeight: 1.55,
              }}
            >
              <p className="m-0">
                “It was a bright cold day in April, and the clocks were striking thirteen.”
              </p>
              <p className="m-0 mt-2 text-[0.875em] text-[var(--muted-foreground)]">
                The quick brown fox jumps over the lazy dog.
              </p>
              <p className="m-0 mt-1 text-[0.875em] tabular-nums text-[var(--muted-foreground)]">
                0123456789
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Button
              variant="ghost"
              size="sm"
              disabled={isDefaultSelected && isPreviewApplied}
              onClick={() => {
                fonts.resetFont();
                onApplied?.();
              }}
            >
              Reset default
            </Button>

            <Button
              size="sm"
              disabled={fonts.previewLoading}
              onClick={async () => {
                await fonts.applyFont(fonts.previewFont);
                onApplied?.();
              }}
            >
              {isPreviewApplied ? "Applied" : "Apply & Save"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export interface FontPickerPopoverProps {
  readonly currentFontFamily?: string;
  readonly onApplyFont?: (family: string | undefined) => void;
  readonly mode?: ResponsiveReaderPopoverMode;
  readonly open?: boolean;
  readonly defaultOpen?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly align?: "start" | "center" | "end";
  readonly triggerClassName?: string;
  readonly fontsState?: UseReaderFontsResult;
  readonly themeVars?: ReaderThemeCssProperties | undefined;
}

export interface ControlledFontPickerPopoverProps
  extends Omit<FontPickerPopoverProps, "fontsState"> {
  readonly fontsState: UseReaderFontsResult;
}

/**
 * Controlled variant that never mounts an internal `useReaderFonts()` hook.
 */
export function ControlledFontPickerPopover({
  currentFontFamily,
  mode = "auto",
  open,
  defaultOpen,
  onOpenChange,
  align = "end",
  triggerClassName,
  fontsState: fonts,
  themeVars,
}: ControlledFontPickerPopoverProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(Boolean(defaultOpen));

  const isControlled = open !== undefined;
  const isOpen = isControlled ? open : uncontrolledOpen;
  const setIsOpen = (next: boolean) => {
    if (!isControlled) {
      setUncontrolledOpen(next);
    }
    onOpenChange?.(next);
  };

  const displayLabel =
    sanitizeFontFamily(currentFontFamily) ??
    fonts.selectedFont.family ??
    BUNDLED_DEFAULT_FONT.family;

  const triggerButton = (
    <button
      type="button"
      aria-label="Choose font"
      title={displayLabel}
      className={cn(
        "inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-[9px] border border-[var(--border)] bg-[var(--background)] px-2 md:px-2.5 [@media(pointer:coarse)]:min-h-10 [@media(pointer:coarse)]:min-w-10",
        "font-sans text-[0.75rem] font-medium leading-none text-[var(--foreground)] transition-colors",
        "hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)]",
        triggerClassName,
      )}
    >
      <Type
        className="size-3.5 shrink-0 text-[var(--muted-foreground)]"
        strokeWidth={1.75}
        aria-hidden="true"
      />
      <span className="hidden max-w-[120px] truncate md:inline">{displayLabel}</span>
    </button>
  );

  return (
    <ResponsiveReaderPopover
      title="Reader fonts"
      showTitle
      mode={mode}
      open={isOpen}
      onOpenChange={setIsOpen}
      align={align}
      style={themeVars}
      popoverClassName="w-[min(640px,calc(100vw-1rem))] max-h-[min(75dvh,560px)] overflow-y-auto border-[var(--reader-border)] bg-[var(--reader-canvas,var(--popover))] p-2.5 text-[var(--reader-ink,var(--popover-foreground))] sm:w-[min(640px,92vw)] sm:p-4"
      trigger={triggerButton}
    >
      <FontPickerPanel fonts={fonts} onApplied={() => setIsOpen(false)} />
    </ResponsiveReaderPopover>
  );
}

function UncontrolledFontPickerPopover({
  onApplyFont,
  ...rest
}: Omit<FontPickerPopoverProps, "fontsState">) {
  const internalFonts = useReaderFonts(onApplyFont ? { onApplyFont } : {});
  return <ControlledFontPickerPopover {...rest} fontsState={internalFonts} />;
}

/**
 * Accessible reader font picker wrapped in a Radix Popover (desktop) or bottom Sheet (mobile).
 * Only mounts `useReaderFonts()` when `fontsState` is omitted.
 */
export function FontPickerPopover({ fontsState, ...rest }: FontPickerPopoverProps) {
  if (fontsState !== undefined) {
    return <ControlledFontPickerPopover {...rest} fontsState={fontsState} />;
  }
  return <UncontrolledFontPickerPopover {...rest} />;
}

export type { FontCatalogEntry };
