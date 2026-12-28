import {
  type PdfZoomMode,
  type ReaderCapabilities,
  type ReaderColumnCount,
  type ReaderLayoutMode,
  type ReaderPresentationSettings,
  type ReaderTheme,
  getColumnLayoutScale,
  getEffectiveColumnCount,
} from "@lector/reader-core";
import {
  AlignJustify,
  AlignLeft,
  BookOpen,
  Columns2,
  RectangleVertical,
  ScrollText,
} from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover.js";
import { Separator } from "@/components/ui/separator.js";
import { Slider } from "@/components/ui/slider.js";
import { Switch } from "@/components/ui/switch.js";
import { cn } from "@/lib/utils.js";
import {
  READER_THEMES,
  READER_THEME_IDS,
  type ReaderThemeId,
  resolveReaderTheme,
} from "./reader-themes.js";
import { deriveControlVisibility } from "./useReaderController.js";
import type { ReaderPinPrefs } from "./useReaderPreferences.js";

export interface ReaderDisplayPopoverProps {
  readonly capabilities: ReaderCapabilities;
  readonly presentation: ReaderPresentationSettings;
  readonly zoom: PdfZoomMode;
  readonly theme: ReaderTheme;
  readonly prefersDark?: boolean | undefined;
  readonly pinPrefs: ReaderPinPrefs;
  readonly autoLookup?: boolean | undefined;
  readonly onChangeAutoLookup?: ((enabled: boolean) => void) | undefined;
  readonly onChangePresentation: (settings: ReaderPresentationSettings) => void;
  readonly onChangeZoom: (zoom: PdfZoomMode) => void;
  readonly onChangeTheme: (theme: ReaderThemeId) => void;
  readonly onChangePinPref: <K extends keyof ReaderPinPrefs>(
    key: K,
    value: ReaderPinPrefs[K],
  ) => void;
  readonly open?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  readonly className?: string | undefined;
}

const SECTION_LABEL_CLASS =
  "font-sans text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-[var(--reader-muted)]";

const VALUE_CLASS = "font-sans text-[0.75rem] font-medium tabular-nums text-[var(--reader-ink)]";

const SEGMENT_BUTTON_CLASS =
  "inline-flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[9px] px-2.5 font-sans text-[0.75rem] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--reader-accent)]";

const ACTIVE_SEGMENT_CLASS =
  "bg-[var(--reader-accent-soft)] text-[var(--reader-accent)] ring-1 ring-inset ring-[var(--reader-accent-ring)]";

const INACTIVE_SEGMENT_CLASS =
  "text-[var(--reader-muted)] hover:bg-[var(--reader-canvas)]/60 hover:text-[var(--reader-ink)]";

const ZOOM_OPTIONS: ReadonlyArray<{ readonly value: string; readonly label: string }> = [
  { value: "fit-width", label: "Fit width" },
  { value: "fit-page", label: "Fit page" },
  { value: "0.75", label: "75%" },
  { value: "1", label: "100%" },
  { value: "1.25", label: "125%" },
  { value: "1.5", label: "150%" },
  { value: "2", label: "200%" },
];

export type ReaderDisplayPanelBodyProps = Omit<
  ReaderDisplayPopoverProps,
  "open" | "onOpenChange" | "className"
>;

export function ReaderDisplayPanelBody({
  capabilities,
  presentation,
  zoom,
  theme,
  prefersDark = false,
  pinPrefs,
  autoLookup = true,
  onChangeAutoLookup,
  onChangePresentation,
  onChangeZoom,
  onChangeTheme,
  onChangePinPref,
}: ReaderDisplayPanelBodyProps) {
  const controls = deriveControlVisibility(capabilities);
  const activePalette = resolveReaderTheme(theme, prefersDark);
  const layout: ReaderLayoutMode = presentation.layout ?? "paginated";
  const columnCount: ReaderColumnCount = presentation.columnCount ?? 2;
  const effectiveColumnCount = getEffectiveColumnCount(layout, columnCount);
  const layoutScale = getColumnLayoutScale(effectiveColumnCount);
  const fontSize = presentation.fontSize ?? 18;
  const lineHeight = presentation.lineHeight ?? layoutScale.defaultLineHeight;
  const margins = Math.max(
    layoutScale.margins.min,
    Math.min(layoutScale.margins.max, presentation.margins ?? layoutScale.margins.defaultValue),
  );
  const measureCh = Math.max(
    layoutScale.measureCh.min,
    Math.min(
      layoutScale.measureCh.max,
      presentation.measureCh ?? layoutScale.measureCh.defaultValue,
    ),
  );
  const letterSpacing = presentation.letterSpacing ?? 0;
  const textAlign = presentation.textAlign ?? "left";
  const showColumnControl =
    controls.showColumnToggle && (!controls.showLayoutToggle || layout === "paginated");
  const zoomValue = zoom.mode === "custom" ? String(zoom.scale) : zoom.mode;

  return (
    <div className="flex flex-col gap-4 font-sans text-[var(--reader-ink)]">
      {controls.showThemeControl ? (
        <section aria-label="Theme" className="flex flex-col gap-2">
          <span className={SECTION_LABEL_CLASS}>Theme</span>
          <div className="grid grid-cols-2 gap-1.5">
            {READER_THEME_IDS.map((themeId) => {
              const palette = READER_THEMES[themeId];
              const isSelected = activePalette.id === themeId;
              return (
                <button
                  key={themeId}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onChangeTheme(themeId)}
                  className={cn(
                    "flex cursor-pointer items-center gap-2 rounded-[10px] border p-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--reader-accent)]",
                    isSelected
                      ? "border-[var(--reader-accent)] bg-[var(--reader-accent-soft)] ring-1 ring-inset ring-[var(--reader-accent-ring)]"
                      : "border-[var(--reader-border)] bg-transparent hover:bg-[var(--reader-surface)]",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] border border-[var(--reader-border)] font-display text-[0.875rem] font-medium"
                    style={{
                      backgroundColor: palette.canvas,
                      color: palette.ink,
                    }}
                  >
                    Aa
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span
                      className={cn(
                        "truncate text-[0.75rem] font-medium leading-tight",
                        isSelected ? "text-[var(--reader-accent)]" : "text-[var(--reader-ink)]",
                      )}
                    >
                      {palette.label}
                    </span>
                    <span className="text-[0.6875rem] leading-tight tabular-nums text-[var(--reader-muted)]">
                      {palette.contrast}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {controls.showLayoutToggle ? (
        <section aria-label="Layout" className="flex flex-col gap-2">
          <span className={SECTION_LABEL_CLASS}>Layout</span>
          <div className="flex gap-1 rounded-[11px] bg-[var(--reader-surface)] p-1">
            <button
              type="button"
              aria-pressed={layout === "paginated"}
              onClick={() => onChangePresentation({ layout: "paginated" })}
              className={cn(
                SEGMENT_BUTTON_CLASS,
                layout === "paginated" ? ACTIVE_SEGMENT_CLASS : INACTIVE_SEGMENT_CLASS,
              )}
            >
              <BookOpen className="size-3.5" strokeWidth={1.75} />
              Paginated
            </button>
            <button
              type="button"
              aria-pressed={layout === "scroll"}
              onClick={() => onChangePresentation({ layout: "scroll" })}
              className={cn(
                SEGMENT_BUTTON_CLASS,
                layout === "scroll" ? ACTIVE_SEGMENT_CLASS : INACTIVE_SEGMENT_CLASS,
              )}
            >
              <ScrollText className="size-3.5" strokeWidth={1.75} />
              Scroll
            </button>
          </div>
        </section>
      ) : null}

      {showColumnControl ? (
        <section aria-label="Columns" className="flex flex-col gap-2">
          <span className={SECTION_LABEL_CLASS}>Columns</span>
          <div className="flex gap-1 rounded-[11px] bg-[var(--reader-surface)] p-1">
            <button
              type="button"
              aria-label="One column"
              aria-pressed={columnCount === 1}
              onClick={() => onChangePresentation({ columnCount: 1 })}
              className={cn(
                SEGMENT_BUTTON_CLASS,
                columnCount === 1 ? ACTIVE_SEGMENT_CLASS : INACTIVE_SEGMENT_CLASS,
              )}
            >
              <RectangleVertical className="size-3.5" strokeWidth={1.75} />
              One
            </button>
            <button
              type="button"
              aria-label="Two columns"
              aria-pressed={columnCount === 2}
              onClick={() => onChangePresentation({ columnCount: 2 })}
              className={cn(
                SEGMENT_BUTTON_CLASS,
                columnCount === 2 ? ACTIVE_SEGMENT_CLASS : INACTIVE_SEGMENT_CLASS,
              )}
            >
              <Columns2 className="size-3.5" strokeWidth={1.75} />
              Two
            </button>
          </div>
          <p className="m-0 text-[0.6875rem] leading-snug text-[var(--reader-muted)]">
            Margins, measure, and line height adapt to {columnCount === 1 ? "single" : "two"}-column
            view.
          </p>
        </section>
      ) : null}

      {controls.showFontControls ? (
        <section aria-label="Typography" className="flex flex-col gap-3">
          <span className={SECTION_LABEL_CLASS}>Typography</span>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[0.75rem] text-[var(--reader-muted)]">Font size</span>
              <span className={VALUE_CLASS}>{fontSize}px</span>
            </div>
            <Slider
              aria-label="Font size"
              min={10}
              max={40}
              step={1}
              value={[fontSize]}
              onValueChange={([value]) => {
                if (typeof value === "number" && Number.isFinite(value)) {
                  onChangePresentation({ fontSize: value });
                }
              }}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[0.75rem] text-[var(--reader-muted)]">Line height</span>
              <span className={VALUE_CLASS}>{lineHeight.toFixed(1)}</span>
            </div>
            <Slider
              aria-label="Line height"
              min={1}
              max={3}
              step={0.1}
              value={[lineHeight]}
              onValueChange={([value]) => {
                if (typeof value === "number" && Number.isFinite(value)) {
                  onChangePresentation({ lineHeight: Math.round(value * 10) / 10 });
                }
              }}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[0.75rem] text-[var(--reader-muted)]">Margins</span>
              <span className={VALUE_CLASS}>{margins}px</span>
            </div>
            <Slider
              aria-label="Margins"
              min={layoutScale.margins.min}
              max={layoutScale.margins.max}
              step={layoutScale.margins.step}
              value={[margins]}
              onValueChange={([value]) => {
                if (typeof value === "number" && Number.isFinite(value)) {
                  onChangePresentation({ margins: value });
                }
              }}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[0.75rem] text-[var(--reader-muted)]">Measure</span>
              <span className={VALUE_CLASS}>{measureCh}ch</span>
            </div>
            <Slider
              aria-label="Measure"
              min={layoutScale.measureCh.min}
              max={layoutScale.measureCh.max}
              step={layoutScale.measureCh.step}
              value={[measureCh]}
              onValueChange={([value]) => {
                if (typeof value === "number" && Number.isFinite(value)) {
                  onChangePresentation({ measureCh: value });
                }
              }}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[0.75rem] text-[var(--reader-muted)]">Letter spacing</span>
              <span className={VALUE_CLASS}>{letterSpacing.toFixed(2)}em</span>
            </div>
            <Slider
              aria-label="Letter spacing"
              min={-0.05}
              max={0.2}
              step={0.01}
              value={[letterSpacing]}
              onValueChange={([value]) => {
                if (typeof value === "number" && Number.isFinite(value)) {
                  onChangePresentation({ letterSpacing: Math.round(value * 100) / 100 });
                }
              }}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[0.75rem] text-[var(--reader-muted)]">Text align</span>
            <div className="flex gap-1 rounded-[11px] bg-[var(--reader-surface)] p-1">
              <button
                type="button"
                aria-pressed={textAlign === "left"}
                onClick={() => onChangePresentation({ textAlign: "left" })}
                className={cn(
                  SEGMENT_BUTTON_CLASS,
                  textAlign === "left" ? ACTIVE_SEGMENT_CLASS : INACTIVE_SEGMENT_CLASS,
                )}
              >
                <AlignLeft className="size-3.5" strokeWidth={1.75} />
                Left
              </button>
              <button
                type="button"
                aria-pressed={textAlign === "justify"}
                onClick={() => onChangePresentation({ textAlign: "justify" })}
                className={cn(
                  SEGMENT_BUTTON_CLASS,
                  textAlign === "justify" ? ACTIVE_SEGMENT_CLASS : INACTIVE_SEGMENT_CLASS,
                )}
              >
                <AlignJustify className="size-3.5" strokeWidth={1.75} />
                Justify
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {controls.showZoomControls ? (
        <section aria-label="PDF zoom" className="flex flex-col gap-2">
          <span className={SECTION_LABEL_CLASS}>Zoom</span>
          <select
            aria-label="Zoom"
            value={zoomValue}
            onChange={(event) => {
              const value = event.target.value;
              if (value === "fit-width" || value === "fit-page") {
                onChangeZoom({ mode: value });
              } else {
                const scale = Number(value);
                if (Number.isFinite(scale)) {
                  onChangeZoom({ mode: "custom", scale });
                }
              }
            }}
            className="h-9 w-full rounded-[10px] border border-[var(--reader-border)] bg-[var(--reader-canvas)] px-2.5 font-sans text-[0.8125rem] tabular-nums text-[var(--reader-ink)] outline-none focus-visible:border-[var(--reader-accent)]"
          >
            {ZOOM_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </section>
      ) : null}

      {onChangeAutoLookup && (
        <>
          <Separator className="bg-[var(--reader-border)]" />
          <section aria-label="Reading tools" className="flex flex-col gap-2.5">
            <span className={SECTION_LABEL_CLASS}>Reading tools</span>
            <div className="flex items-center justify-between gap-3">
              <label
                htmlFor="display-auto-lookup"
                className="cursor-pointer text-[0.8125rem] text-[var(--reader-ink)]"
              >
                Auto-lookup on select
              </label>
              <Switch
                id="display-auto-lookup"
                checked={autoLookup}
                onCheckedChange={onChangeAutoLookup}
              />
            </div>
          </section>
        </>
      )}

      <Separator className="bg-[var(--reader-border)]" />

      <section aria-label="Reader Mode pins" className="flex flex-col gap-2.5">
        <span className={SECTION_LABEL_CLASS}>Reader Mode pins</span>
        <div className="flex items-center justify-between gap-3">
          <label
            htmlFor="pin-top-bar"
            className="cursor-pointer text-[0.8125rem] text-[var(--reader-ink)]"
          >
            Pin top bar
          </label>
          <Switch
            id="pin-top-bar"
            checked={pinPrefs.pinTopBar}
            onCheckedChange={(checked) => onChangePinPref("pinTopBar", checked)}
          />
        </div>
        <div className="flex items-center justify-between gap-3">
          <label
            htmlFor="pin-bottom-bar"
            className="cursor-pointer text-[0.8125rem] text-[var(--reader-ink)]"
          >
            Pin bottom bar
          </label>
          <Switch
            id="pin-bottom-bar"
            checked={pinPrefs.pinBottomBar}
            onCheckedChange={(checked) => onChangePinPref("pinBottomBar", checked)}
          />
        </div>
        <div className="flex items-center justify-between gap-3">
          <label
            htmlFor="pin-quick-actions"
            className="cursor-pointer text-[0.8125rem] text-[var(--reader-ink)]"
          >
            Pin quick actions
          </label>
          <Switch
            id="pin-quick-actions"
            checked={pinPrefs.pinQuickActions}
            onCheckedChange={(checked) => onChangePinPref("pinQuickActions", checked)}
          />
        </div>
      </section>
    </div>
  );
}

export function ReaderDisplayPopover({
  open,
  onOpenChange,
  className,
  ...bodyProps
}: ReaderDisplayPopoverProps) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Display settings"
          className={cn(
            "size-8 rounded-[10px] font-display text-[0.9375rem] font-medium text-[var(--reader-muted)] transition-colors hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] focus-visible:outline-[var(--reader-accent)] data-[state=open]:bg-[var(--reader-accent-soft)] data-[state=open]:text-[var(--reader-accent)]",
            className,
          )}
        >
          Aa
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        className="max-h-[min(80vh,640px)] w-80 overflow-y-auto border border-[var(--reader-border)] bg-[var(--reader-canvas)] p-4 text-[var(--reader-ink)] shadow-lg"
      >
        <ReaderDisplayPanelBody {...bodyProps} />
      </PopoverContent>
    </Popover>
  );
}
