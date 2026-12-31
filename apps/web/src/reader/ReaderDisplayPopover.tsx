import {
  type PdfZoomMode,
  type ProgressDisplayMetric,
  type ReaderCapabilities,
  type ReaderColumnCount,
  type ReaderLayoutMode,
  type ReaderPresentationSettings,
  type ReaderTheme,
  type ReadingSpeedState,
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
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button.js";
import { Input } from "@/components/ui/input.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.js";
import { Separator } from "@/components/ui/separator.js";
import { Slider } from "@/components/ui/slider.js";
import { Switch } from "@/components/ui/switch.js";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs.js";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group.js";
import { cn } from "@/lib/utils.js";
import type { ReaderThemeCssProperties } from "../theme/reader-theme-types.js";
import {
  READER_THEMES,
  READER_THEME_IDS,
  type ReaderThemeId,
  getReaderThemeCssVars,
  resolveReaderTheme,
} from "./reader-themes.js";
import type { ScreenAwakePauseReason, ScreenAwakeStatus } from "./screen-awake-controller.js";
import {
  IDLE_TIMEOUT_PRESET_MINUTES,
  MAX_IDLE_TIMEOUT_MINUTES,
  MIN_IDLE_TIMEOUT_MINUTES,
  clampIdleTimeoutMinutes,
} from "./screen-awake-prefs.js";
import { deriveControlVisibility } from "./useReaderController.js";
import { EdgeTapZoneControl } from "./EdgeTapZoneControl.js";
import {
  READER_PRESENTATION_BOUNDS,
  READER_TOUCH_HIT_TARGET_CLASS,
} from "./reader-ui-constants.js";
import { ResponsiveReaderPopover } from "./ResponsiveReaderPopover.js";
import type { EdgeTapThreshold, ReaderPinPrefs } from "./useReaderPreferences.js";

export type ReaderDisplayTab = "theme" | "text" | "controls";

export interface ReaderScreenAwakeControls {
  readonly supported: boolean;
  readonly enabled: boolean;
  readonly status: ScreenAwakeStatus;
  readonly pauseReason: ScreenAwakePauseReason;
  readonly batteryLevel: number | null;
  readonly autoReleaseOnIdle: boolean;
  readonly idleTimeoutMinutes: number;
  readonly onChangeEnabled: (enabled: boolean) => void;
  readonly onChangeAutoReleaseOnIdle: (enabled: boolean) => void;
  readonly onChangeIdleTimeoutMinutes: (minutes: number) => void;
  readonly onRetry?: (() => void) | undefined;
}

export interface ReaderDisplayPopoverProps {
  readonly capabilities: ReaderCapabilities;
  readonly presentation: ReaderPresentationSettings;
  readonly zoom: PdfZoomMode;
  readonly theme: ReaderTheme;
  readonly prefersDark?: boolean | undefined;
  readonly pinPrefs: ReaderPinPrefs;
  readonly edgeTapThreshold?: EdgeTapThreshold | undefined;
  readonly onChangeEdgeTapThreshold?: ((threshold: EdgeTapThreshold) => void) | undefined;
  readonly autoLookup?: boolean | undefined;
  readonly onChangeAutoLookup?: ((enabled: boolean) => void) | undefined;
  readonly screenAwake?: ReaderScreenAwakeControls | undefined;
  readonly progressMetric?: ProgressDisplayMetric | undefined;
  readonly availableProgressMetrics?: readonly ProgressDisplayMetric[] | undefined;
  readonly onChangeProgressMetric?: ((metric: ProgressDisplayMetric) => void) | undefined;
  readonly readingSpeed?: ReadingSpeedState | undefined;
  readonly onResetReadingSpeed?: (() => void) | undefined;
  readonly onChangePresentation: (settings: ReaderPresentationSettings) => void;
  readonly onChangeZoom: (zoom: PdfZoomMode) => void;
  readonly onChangeTheme: (theme: ReaderThemeId) => void;
  readonly onChangePinPref: <K extends keyof ReaderPinPrefs>(
    key: K,
    value: ReaderPinPrefs[K],
  ) => void;
  readonly defaultTab?: ReaderDisplayTab | undefined;
  readonly open?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  readonly className?: string | undefined;
}

const SECTION_LABEL_CLASS =
  "font-sans text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-[var(--reader-muted)]";

const VALUE_CLASS = "font-sans text-[0.75rem] font-medium tabular-nums text-[var(--reader-ink)]";

const SEGMENT_BUTTON_CLASS =
  "inline-flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[9px] px-2.5 font-sans text-[0.75rem] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--reader-accent)] [@media(pointer:coarse)]:min-h-10";

const ACTIVE_TOGGLE_CLASS =
  "data-[state=on]:bg-[var(--reader-accent-soft)] data-[state=on]:text-[var(--reader-accent)]";

const INACTIVE_SEGMENT_CLASS =
  "text-[var(--reader-muted)] hover:bg-[var(--reader-canvas)]/60 hover:text-[var(--reader-ink)]";

const TAB_TRIGGER_CLASS =
  "flex-1 rounded-[8px] px-1.5 py-1.5 text-[0.75rem] text-[var(--reader-muted)] hover:text-[var(--reader-ink)] focus-visible:outline-[var(--reader-accent)] data-[state=active]:bg-[var(--reader-accent-soft)] data-[state=active]:text-[var(--reader-accent)] data-[state=active]:shadow-none dark:data-[state=active]:bg-[var(--reader-accent-soft)] dark:data-[state=active]:text-[var(--reader-accent)] [@media(pointer:coarse)]:min-h-10 sm:px-2.5";

const ZOOM_OPTIONS: ReadonlyArray<{ readonly value: string; readonly label: string }> = [
  { value: "fit-width", label: "Fit width" },
  { value: "fit-page", label: "Fit page" },
  { value: "0.75", label: "75%" },
  { value: "1", label: "100%" },
  { value: "1.25", label: "125%" },
  { value: "1.5", label: "150%" },
  { value: "2", label: "200%" },
];

const PROGRESS_METRIC_LABELS: Readonly<Record<ProgressDisplayMetric, string>> = {
  percentage: "Percentage",
  location: "Location",
  "time-left-in-chapter": "Chapter time",
  "time-left-in-book": "Book time",
  page: "Page",
};

function formatSpeedStatusSummary(speed: ReadingSpeedState): string {
  switch (speed.status) {
    case "calibrated":
      return `${speed.effectiveWpm} WPM · Calibrated`;
    case "estimating":
      return `${speed.effectiveWpm} WPM · Estimating`;
    case "learning":
      return `~${speed.effectiveWpm} WPM · Learning speed`;
  }
}

function isPresetIdleTimeout(minutes: number): boolean {
  return IDLE_TIMEOUT_PRESET_MINUTES.some((preset) => preset === minutes);
}

function formatScreenAwakeStatus(
  status: ScreenAwakeStatus,
  pauseReason: ScreenAwakePauseReason,
  batteryLevel: number | null,
): string {
  if (status === "active") {
    return "Staying awake while you read";
  }
  switch (pauseReason) {
    case "idle":
      return "Paused while idle";
    case "hidden":
      return "Paused in background";
    case "low-battery":
      return batteryLevel !== null
        ? `Paused to save battery (${Math.round(batteryLevel * 100)}%)`
        : "Paused to save battery";
    case "system-override":
      return "Paused by your device’s power settings";
    case "error":
      return "Couldn’t keep screen on right now";
    default:
      return "Turning on…";
  }
}

function ReaderScreenAwakeSection({
  screenAwake,
  activePaletteId,
  themeVars,
}: {
  readonly screenAwake: ReaderScreenAwakeControls;
  readonly activePaletteId: ReaderThemeId;
  readonly themeVars: ReaderThemeCssProperties;
}) {
  const isPreset = isPresetIdleTimeout(screenAwake.idleTimeoutMinutes);
  const [customMode, setCustomMode] = useState(() => !isPreset);
  const [customDraft, setCustomDraft] = useState(() => String(screenAwake.idleTimeoutMinutes));
  const customInputRef = useRef<HTMLInputElement | null>(null);
  const enabledId = useId();
  const autoReleaseId = useId();
  const customTimeoutId = useId();

  useEffect(() => {
    if (
      typeof document !== "undefined" &&
      customInputRef.current &&
      document.activeElement === customInputRef.current
    ) {
      return;
    }
    setCustomDraft(String(screenAwake.idleTimeoutMinutes));
  }, [screenAwake.idleTimeoutMinutes]);

  const showCustomInput = customMode || !isPreset;
  const selectValue = !screenAwake.autoReleaseOnIdle
    ? "indefinite"
    : showCustomInput
      ? "custom"
      : String(screenAwake.idleTimeoutMinutes);
  const selectLabel = !screenAwake.autoReleaseOnIdle
    ? "Indefinite"
    : showCustomInput
      ? "Custom…"
      : `${screenAwake.idleTimeoutMinutes} min`;
  const showRetry =
    (screenAwake.pauseReason === "system-override" || screenAwake.pauseReason === "error") &&
    screenAwake.onRetry !== undefined;

  return (
    <section aria-label="Screen" className="flex flex-col gap-2.5">
      <span className={SECTION_LABEL_CLASS}>Screen</span>
      {!screenAwake.supported ? (
        <p className="m-0 text-[0.75rem] leading-snug text-[var(--reader-muted)]">
          Not available on this device or browser.
        </p>
      ) : (
        <>
          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor={enabledId}
              className="cursor-pointer text-[0.8125rem] text-[var(--reader-ink)]"
            >
              Keep screen on
            </label>
            <Switch
              id={enabledId}
              checked={screenAwake.enabled}
              onCheckedChange={screenAwake.onChangeEnabled}
            />
          </div>

          {screenAwake.enabled ? (
            <>
              <div className="flex items-center justify-between gap-2 text-[0.6875rem] text-[var(--reader-muted)]">
                <span role="status" aria-live="polite">
                  {formatScreenAwakeStatus(
                    screenAwake.status,
                    screenAwake.pauseReason,
                    screenAwake.batteryLevel,
                  )}
                </span>
                {showRetry && screenAwake.onRetry ? (
                  <button
                    type="button"
                    onClick={screenAwake.onRetry}
                    className="shrink-0 cursor-pointer rounded-[6px] px-1.5 py-0.5 font-sans text-[0.6875rem] font-medium text-[var(--reader-muted)] underline-offset-2 transition-colors hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--reader-accent)]"
                  >
                    Try again
                  </button>
                ) : null}
              </div>

              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-3">
                  <label
                    htmlFor={autoReleaseId}
                    className="cursor-pointer text-[0.8125rem] text-[var(--reader-ink)]"
                  >
                    Pause when idle
                  </label>
                  <Switch
                    id={autoReleaseId}
                    checked={screenAwake.autoReleaseOnIdle}
                    onCheckedChange={screenAwake.onChangeAutoReleaseOnIdle}
                  />
                </div>
                <p className="m-0 text-[0.6875rem] leading-snug text-[var(--reader-muted)]">
                  Lets your screen sleep if you step away.
                </p>
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[0.8125rem] text-[var(--reader-ink)]">Pause after</span>
                  <Select
                    value={selectValue}
                    onValueChange={(value) => {
                      if (value === "indefinite") {
                        setCustomMode(false);
                        screenAwake.onChangeAutoReleaseOnIdle(false);
                        return;
                      }
                      if (value === "custom") {
                        setCustomMode(true);
                        setCustomDraft(String(screenAwake.idleTimeoutMinutes));
                        if (!screenAwake.autoReleaseOnIdle) {
                          screenAwake.onChangeAutoReleaseOnIdle(true);
                        }
                        return;
                      }
                      const parsed = Number(value);
                      if (Number.isFinite(parsed)) {
                        setCustomMode(false);
                        setCustomDraft(String(parsed));
                        if (!screenAwake.autoReleaseOnIdle) {
                          screenAwake.onChangeAutoReleaseOnIdle(true);
                        }
                        screenAwake.onChangeIdleTimeoutMinutes(parsed);
                      }
                    }}
                  >
                    <SelectTrigger
                      aria-label="Pause after"
                      className="h-8 w-28 rounded-[10px] border-0 bg-[var(--reader-surface)] px-2.5 text-[0.75rem] tabular-nums text-[var(--reader-ink)] hover:bg-[var(--reader-surface)]/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--reader-accent)]"
                    >
                      <SelectValue>{selectLabel}</SelectValue>
                    </SelectTrigger>
                    <SelectContent
                      data-reader-theme={activePaletteId}
                      style={themeVars}
                      className="border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[var(--reader-ink)]"
                    >
                      {IDLE_TIMEOUT_PRESET_MINUTES.map((minutes) => (
                        <SelectItem key={minutes} value={String(minutes)}>
                          {minutes} min
                        </SelectItem>
                      ))}
                      <SelectItem value="custom">Custom…</SelectItem>
                      <SelectItem value="indefinite">Indefinite</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {screenAwake.autoReleaseOnIdle && showCustomInput ? (
                  <div className="flex items-center justify-end gap-2">
                    <Input
                      ref={customInputRef}
                      id={customTimeoutId}
                      aria-label="Custom pause time in minutes"
                      type="number"
                      min={MIN_IDLE_TIMEOUT_MINUTES}
                      max={MAX_IDLE_TIMEOUT_MINUTES}
                      step={1}
                      value={customDraft}
                      onChange={(event) => {
                        const raw = event.target.value;
                        setCustomDraft(raw);
                        if (!/^\d+$/.test(raw.trim())) {
                          return;
                        }
                        const parsed = Number(raw);
                        if (
                          Number.isInteger(parsed) &&
                          parsed >= MIN_IDLE_TIMEOUT_MINUTES &&
                          parsed <= MAX_IDLE_TIMEOUT_MINUTES
                        ) {
                          screenAwake.onChangeIdleTimeoutMinutes(parsed);
                        }
                      }}
                      onBlur={() => {
                        const parsed = Number(customDraft);
                        const next = clampIdleTimeoutMinutes(parsed);
                        setCustomDraft(String(next));
                        if (next !== screenAwake.idleTimeoutMinutes) {
                          screenAwake.onChangeIdleTimeoutMinutes(next);
                        }
                      }}
                      className="h-8 w-20 rounded-[10px] border-[var(--reader-border)] bg-[var(--reader-surface)] px-2.5 text-right text-[0.75rem] tabular-nums text-[var(--reader-ink)] focus-visible:border-[var(--reader-accent)] focus-visible:bg-[var(--reader-canvas)] focus-visible:ring-[var(--reader-accent-ring)]"
                    />
                    <span className="text-[0.75rem] text-[var(--reader-muted)]">min</span>
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
        </>
      )}
    </section>
  );
}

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
  edgeTapThreshold = "medium",
  onChangeEdgeTapThreshold,
  autoLookup = true,
  onChangeAutoLookup,
  screenAwake,
  progressMetric = "percentage",
  availableProgressMetrics,
  onChangeProgressMetric,
  readingSpeed,
  onResetReadingSpeed,
  onChangePresentation,
  onChangeZoom,
  onChangeTheme,
  onChangePinPref,
  defaultTab = "theme",
}: ReaderDisplayPanelBodyProps) {
  const controls = deriveControlVisibility(capabilities);
  const autoLookupId = useId();
  const pinTopBarId = useId();
  const pinBottomBarId = useId();
  const pinQuickActionsId = useId();
  const activePalette = resolveReaderTheme(theme, prefersDark);
  const themeVars = getReaderThemeCssVars(theme, prefersDark);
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
  const showTextTab = controls.showFontControls;
  const resolvedDefaultTab: ReaderDisplayTab =
    defaultTab === "text" && !showTextTab ? "theme" : defaultTab;
  const hasProgressControls =
    onChangeProgressMetric !== undefined &&
    availableProgressMetrics !== undefined &&
    availableProgressMetrics.length > 0;
  const showEdgeTapControl =
    controls.showPagination && layout === "paginated" && onChangeEdgeTapThreshold !== undefined;

  return (
    <Tabs
      defaultValue={resolvedDefaultTab}
      data-reader-theme={activePalette.id}
      style={themeVars}
      className="gap-4 font-sans text-[var(--reader-ink)]"
    >
      <TabsList
        aria-label="Display setting sections"
        className="flex w-full gap-1 rounded-[11px] bg-[var(--reader-surface)] p-1"
      >
        <TabsTrigger value="theme" className={TAB_TRIGGER_CLASS}>
          Theme
        </TabsTrigger>
        {showTextTab ? (
          <TabsTrigger value="text" className={TAB_TRIGGER_CLASS}>
            Text
          </TabsTrigger>
        ) : null}
        <TabsTrigger value="controls" className={TAB_TRIGGER_CLASS}>
          Controls
        </TabsTrigger>
      </TabsList>

      <TabsContent value="theme" className="flex flex-col gap-4 data-[state=inactive]:hidden">
        {controls.showThemeControl ? (
          <section aria-label="Theme" className="flex flex-col gap-2">
            <span className={SECTION_LABEL_CLASS}>Theme</span>
            <ToggleGroup
              type="single"
              aria-label="Theme"
              value={activePalette.id}
              onValueChange={(value) => {
                if (value) {
                  onChangeTheme(value as ReaderThemeId);
                }
              }}
              className="grid w-full grid-cols-1 gap-1.5 bg-transparent p-0 min-[360px]:grid-cols-2"
            >
              {READER_THEME_IDS.map((themeId) => {
                const palette = READER_THEMES[themeId];
                const isSelected = activePalette.id === themeId;
                return (
                  <ToggleGroupItem
                    key={themeId}
                    value={themeId}
                    className={cn(
                      "flex h-auto w-full items-center justify-start gap-2 rounded-[10px] border-0 p-2 text-left transition-colors focus-visible:outline-[var(--reader-accent)]",
                      isSelected
                        ? "bg-[var(--reader-accent-soft)] text-[var(--reader-accent)] hover:bg-[var(--reader-accent-soft)] hover:text-[var(--reader-accent)] data-[state=on]:bg-[var(--reader-accent-soft)] data-[state=on]:text-[var(--reader-accent)]"
                        : "bg-[var(--reader-surface)]/70 text-[var(--reader-ink)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)]",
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
                  </ToggleGroupItem>
                );
              })}
            </ToggleGroup>
          </section>
        ) : null}

        {controls.showLayoutToggle || showColumnControl ? (
          <>
            <Separator className="bg-[var(--reader-border)]" />
            <div className="flex flex-col gap-3">
              {controls.showLayoutToggle ? (
                <section aria-label="Layout" className="flex flex-col gap-2">
                  <span className={SECTION_LABEL_CLASS}>Layout</span>
                  <ToggleGroup
                    type="single"
                    aria-label="Layout"
                    value={layout}
                    onValueChange={(value) => {
                      if (value) {
                        onChangePresentation({ layout: value as ReaderLayoutMode });
                      }
                    }}
                    className="flex w-full gap-1 rounded-[11px] bg-[var(--reader-surface)] p-1"
                  >
                    <ToggleGroupItem
                      value="paginated"
                      className={cn(
                        SEGMENT_BUTTON_CLASS,
                        ACTIVE_TOGGLE_CLASS,
                        INACTIVE_SEGMENT_CLASS,
                      )}
                    >
                      <BookOpen className="size-3.5" strokeWidth={1.75} />
                      Paginated
                    </ToggleGroupItem>
                    <ToggleGroupItem
                      value="scroll"
                      className={cn(
                        SEGMENT_BUTTON_CLASS,
                        ACTIVE_TOGGLE_CLASS,
                        INACTIVE_SEGMENT_CLASS,
                      )}
                    >
                      <ScrollText className="size-3.5" strokeWidth={1.75} />
                      Scroll
                    </ToggleGroupItem>
                  </ToggleGroup>
                </section>
              ) : null}

              {showColumnControl ? (
                <section aria-label="Columns" className="flex flex-col gap-2">
                  <span className={SECTION_LABEL_CLASS}>Columns</span>
                  <ToggleGroup
                    type="single"
                    aria-label="Columns"
                    value={String(columnCount)}
                    onValueChange={(value) => {
                      if (value === "1" || value === "2") {
                        onChangePresentation({ columnCount: Number(value) as ReaderColumnCount });
                      }
                    }}
                    className="flex w-full gap-1 rounded-[11px] bg-[var(--reader-surface)] p-1"
                  >
                    <ToggleGroupItem
                      value="1"
                      aria-label="One column"
                      className={cn(
                        SEGMENT_BUTTON_CLASS,
                        ACTIVE_TOGGLE_CLASS,
                        INACTIVE_SEGMENT_CLASS,
                      )}
                    >
                      <RectangleVertical className="size-3.5" strokeWidth={1.75} />
                      One
                    </ToggleGroupItem>
                    <ToggleGroupItem
                      value="2"
                      aria-label="Two columns"
                      className={cn(
                        SEGMENT_BUTTON_CLASS,
                        ACTIVE_TOGGLE_CLASS,
                        INACTIVE_SEGMENT_CLASS,
                      )}
                    >
                      <Columns2 className="size-3.5" strokeWidth={1.75} />
                      Two
                    </ToggleGroupItem>
                  </ToggleGroup>
                  <p className="m-0 text-[0.6875rem] leading-snug text-[var(--reader-muted)]">
                    Margins, line width, and spacing adapt to {columnCount === 1 ? "single" : "two"}
                    -column view.
                  </p>
                </section>
              ) : null}
            </div>
          </>
        ) : null}

        {controls.showZoomControls ? (
          <>
            <Separator className="bg-[var(--reader-border)]" />
            <section aria-label="PDF zoom" className="flex flex-col gap-2">
              <span className={SECTION_LABEL_CLASS}>Zoom</span>
              <Select
                value={zoomValue}
                onValueChange={(value) => {
                  if (value === "fit-width" || value === "fit-page") {
                    onChangeZoom({ mode: value });
                  } else {
                    const scale = Number(value);
                    if (Number.isFinite(scale)) {
                      onChangeZoom({ mode: "custom", scale });
                    }
                  }
                }}
              >
                <SelectTrigger
                  aria-label="Zoom"
                  className="h-9 w-full rounded-[10px] border-0 bg-[var(--reader-surface)] px-2.5 text-[0.8125rem] tabular-nums text-[var(--reader-ink)] hover:bg-[var(--reader-surface)]/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--reader-accent)]"
                >
                  <SelectValue>
                    {ZOOM_OPTIONS.find((option) => option.value === zoomValue)?.label ?? zoomValue}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent
                  data-reader-theme={activePalette.id}
                  style={themeVars}
                  className="border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[var(--reader-ink)]"
                >
                  {ZOOM_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </section>
          </>
        ) : null}
      </TabsContent>

      {showTextTab ? (
        <TabsContent value="text" className="flex flex-col gap-4 data-[state=inactive]:hidden">
          <section aria-label="Typography" className="flex flex-col gap-3.5">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[0.75rem] text-[var(--reader-muted)]">Font size</span>
                <span className={VALUE_CLASS}>{fontSize}px</span>
              </div>
              <div className="[@media(pointer:coarse)]:py-1.5">
                <Slider
                  aria-label="Font size"
                  min={READER_PRESENTATION_BOUNDS.fontSize.min}
                  max={READER_PRESENTATION_BOUNDS.fontSize.max}
                  step={1}
                  value={[fontSize]}
                  onValueChange={([value]) => {
                    if (typeof value === "number" && Number.isFinite(value)) {
                      onChangePresentation({ fontSize: value });
                    }
                  }}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-x-4 gap-y-3 min-[360px]:grid-cols-2 min-[360px]:gap-y-3.5">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-[0.75rem] text-[var(--reader-muted)]">
                    Line height
                  </span>
                  <span className={VALUE_CLASS}>{lineHeight.toFixed(1)}</span>
                </div>
                <Slider
                  aria-label="Line height"
                  min={READER_PRESENTATION_BOUNDS.lineHeight.min}
                  max={READER_PRESENTATION_BOUNDS.lineHeight.max}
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
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-[0.75rem] text-[var(--reader-muted)]">
                    Letter spacing
                  </span>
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
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-[0.75rem] text-[var(--reader-muted)]">
                    Margins
                  </span>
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
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate text-[0.75rem] text-[var(--reader-muted)]">
                    Line width
                  </span>
                  <span className={VALUE_CLASS}>{measureCh}ch</span>
                </div>
                <Slider
                  aria-label="Line width"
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
            </div>

            <div className="flex flex-col gap-1.5 pt-0.5">
              <span className="text-[0.75rem] text-[var(--reader-muted)]">Text align</span>
              <ToggleGroup
                type="single"
                aria-label="Text align"
                value={textAlign}
                onValueChange={(value) => {
                  if (value === "left" || value === "justify") {
                    onChangePresentation({ textAlign: value });
                  }
                }}
                className="flex w-full gap-1 rounded-[11px] bg-[var(--reader-surface)] p-1"
              >
                <ToggleGroupItem
                  value="left"
                  className={cn(SEGMENT_BUTTON_CLASS, ACTIVE_TOGGLE_CLASS, INACTIVE_SEGMENT_CLASS)}
                >
                  <AlignLeft className="size-3.5" strokeWidth={1.75} />
                  Left
                </ToggleGroupItem>
                <ToggleGroupItem
                  value="justify"
                  className={cn(SEGMENT_BUTTON_CLASS, ACTIVE_TOGGLE_CLASS, INACTIVE_SEGMENT_CLASS)}
                >
                  <AlignJustify className="size-3.5" strokeWidth={1.75} />
                  Justify
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
          </section>
        </TabsContent>
      ) : null}

      <TabsContent value="controls" className="flex flex-col gap-4 data-[state=inactive]:hidden">
        {hasProgressControls && availableProgressMetrics && onChangeProgressMetric ? (
          <section aria-label="Progress display" className="flex flex-col gap-2">
            <span className={SECTION_LABEL_CLASS}>Progress display</span>
            <ToggleGroup
              type="single"
              aria-label="Progress display"
              value={progressMetric}
              onValueChange={(value) => {
                if (value) {
                  onChangeProgressMetric(value as ProgressDisplayMetric);
                }
              }}
              className="grid w-full grid-cols-1 gap-1.5 bg-transparent p-0 min-[360px]:grid-cols-2"
            >
              {availableProgressMetrics.map((metric) => (
                <ToggleGroupItem
                  key={metric}
                  value={metric}
                  className="h-8 w-full rounded-[9px] bg-[var(--reader-surface)]/70 px-2.5 text-[0.75rem] text-[var(--reader-muted)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] focus-visible:outline-[var(--reader-accent)] data-[state=on]:bg-[var(--reader-accent-soft)] data-[state=on]:text-[var(--reader-accent)] [@media(pointer:coarse)]:min-h-10"
                >
                  {PROGRESS_METRIC_LABELS[metric]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            {readingSpeed ? (
              <div className="mt-1 flex items-center justify-between gap-2 text-[0.6875rem] text-[var(--reader-muted)]">
                <span className="tabular-nums">{formatSpeedStatusSummary(readingSpeed)}</span>
                {onResetReadingSpeed ? (
                  <button
                    type="button"
                    onClick={onResetReadingSpeed}
                    className="cursor-pointer rounded-[6px] px-1.5 py-0.5 font-sans text-[0.6875rem] font-medium text-[var(--reader-muted)] underline-offset-2 transition-colors hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--reader-accent)]"
                  >
                    Reset speed
                  </button>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}

        {showEdgeTapControl && onChangeEdgeTapThreshold ? (
          <>
            {hasProgressControls ? <Separator className="bg-[var(--reader-border)]" /> : null}
            <EdgeTapZoneControl value={edgeTapThreshold} onChange={onChangeEdgeTapThreshold} />
          </>
        ) : null}

        {onChangeAutoLookup ? (
          <>
            {hasProgressControls || showEdgeTapControl ? (
              <Separator className="bg-[var(--reader-border)]" />
            ) : null}
            <section aria-label="Reading tools" className="flex flex-col gap-2.5">
              <span className={SECTION_LABEL_CLASS}>Reading tools</span>
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor={autoLookupId}
                  className="cursor-pointer text-[0.8125rem] text-[var(--reader-ink)]"
                >
                  Auto-lookup on select
                </label>
                <Switch
                  id={autoLookupId}
                  checked={autoLookup}
                  onCheckedChange={onChangeAutoLookup}
                />
              </div>
            </section>
          </>
        ) : null}

        {screenAwake ? (
          <>
            {hasProgressControls || showEdgeTapControl || onChangeAutoLookup ? (
              <Separator className="bg-[var(--reader-border)]" />
            ) : null}
            <ReaderScreenAwakeSection
              screenAwake={screenAwake}
              activePaletteId={activePalette.id}
              themeVars={themeVars}
            />
          </>
        ) : null}

        {hasProgressControls || showEdgeTapControl || onChangeAutoLookup || screenAwake ? (
          <Separator className="bg-[var(--reader-border)]" />
        ) : null}

        <section aria-label="Reader Mode pins" className="flex flex-col gap-2.5">
          <span className={SECTION_LABEL_CLASS}>Reader Mode pins</span>
          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor={pinTopBarId}
              className="cursor-pointer text-[0.8125rem] text-[var(--reader-ink)]"
            >
              Pin top bar
            </label>
            <Switch
              id={pinTopBarId}
              checked={pinPrefs.pinTopBar}
              onCheckedChange={(checked) => onChangePinPref("pinTopBar", checked)}
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor={pinBottomBarId}
              className="cursor-pointer text-[0.8125rem] text-[var(--reader-ink)]"
            >
              Pin bottom bar
            </label>
            <Switch
              id={pinBottomBarId}
              checked={pinPrefs.pinBottomBar}
              onCheckedChange={(checked) => onChangePinPref("pinBottomBar", checked)}
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor={pinQuickActionsId}
              className="cursor-pointer text-[0.8125rem] text-[var(--reader-ink)]"
            >
              Pin quick actions
            </label>
            <Switch
              id={pinQuickActionsId}
              checked={pinPrefs.pinQuickActions}
              onCheckedChange={(checked) => onChangePinPref("pinQuickActions", checked)}
            />
          </div>
        </section>
      </TabsContent>
    </Tabs>
  );
}

export function ReaderDisplayPopover({
  open,
  onOpenChange,
  className,
  ...bodyProps
}: ReaderDisplayPopoverProps) {
  const activePalette = resolveReaderTheme(bodyProps.theme, bodyProps.prefersDark);
  const themeVars = getReaderThemeCssVars(bodyProps.theme, bodyProps.prefersDark);
  return (
    <ResponsiveReaderPopover
      title="Display settings"
      open={open}
      onOpenChange={onOpenChange}
      align="end"
      sideOffset={8}
      dataReaderTheme={activePalette.id}
      style={themeVars}
      popoverClassName="w-[336px] max-w-[calc(100vw-1rem)] max-h-[min(75dvh,560px)] overflow-y-auto border-[var(--reader-border)] bg-[var(--reader-canvas)] p-2.5 text-[var(--reader-ink)] shadow-lg sm:p-4"
      sheetBodyClassName="px-3.5 pt-1 pb-5"
      trigger={
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Display settings"
          className={cn(
            "size-8 rounded-[10px] font-display text-[0.9375rem] font-medium text-[var(--reader-muted)] transition-colors hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] focus-visible:outline-[var(--reader-accent)] data-[state=open]:bg-[var(--reader-accent-soft)] data-[state=open]:text-[var(--reader-accent)]",
            READER_TOUCH_HIT_TARGET_CLASS,
            className,
          )}
        >
          Aa
        </Button>
      }
    >
      <ReaderDisplayPanelBody {...bodyProps} />
    </ResponsiveReaderPopover>
  );
}
