import type {
  PdfZoomMode,
  ReaderCapabilities,
  ReaderLayoutMode,
  ReaderPresentationSettings,
  ReaderTheme,
} from "@lector/reader-core";
import { Input } from "@/components/ui/input.js";
import { Label } from "@/components/ui/label.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.js";
import { deriveControlVisibility } from "./useReaderController.js";

export interface ReaderSettingsPanelProps {
  readonly capabilities: ReaderCapabilities;
  readonly presentation: ReaderPresentationSettings;
  readonly zoom: PdfZoomMode;
  readonly onChangePresentation: (settings: ReaderPresentationSettings) => void;
  readonly onChangeZoom: (zoom: PdfZoomMode) => void;
}

const COMPACT_TRIGGER_CLASS =
  "h-8 w-auto min-w-[5.25rem] rounded-[9px] border border-[var(--border)] bg-[var(--background)] px-2 text-[0.8125rem] tabular-nums sm:min-w-[6.5rem] sm:px-2.5";

const COMPACT_INPUT_CLASS =
  "h-8 w-14 rounded-[9px] border border-[var(--border)] bg-[var(--background)] px-2 text-[0.8125rem] tabular-nums sm:w-16 sm:px-2.5";

export function ReaderSettingsPanel({
  capabilities,
  presentation,
  zoom,
  onChangePresentation,
  onChangeZoom,
}: ReaderSettingsPanelProps) {
  const controls = deriveControlVisibility(capabilities);
  const hasAnySetting =
    controls.showLayoutToggle ||
    controls.showFontControls ||
    controls.showThemeControl ||
    controls.showZoomControls;

  if (!hasAnySetting) {
    return null;
  }

  return (
    <fieldset
      aria-label="Reader settings"
      className="m-0 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[14px] border-0 bg-[var(--surface-soft)] px-2.5 py-2 sm:gap-x-5 sm:gap-y-2.5 sm:px-3.5 sm:py-2.5"
    >
      <legend className="float-left mr-1 font-sans text-[0.75rem] font-medium uppercase tracking-[0.06em] text-[var(--muted-foreground)]">
        Settings
      </legend>

      {controls.showLayoutToggle && (
        <div className="inline-flex items-center gap-2 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
          <span>Layout</span>
          <Select
            value={presentation.layout ?? "paginated"}
            onValueChange={(value) => onChangePresentation({ layout: value as ReaderLayoutMode })}
          >
            <SelectTrigger aria-label="Layout" className={COMPACT_TRIGGER_CLASS}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="paginated">Paginated</SelectItem>
              <SelectItem value="scroll">Scroll</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {controls.showThemeControl && (
        <div className="inline-flex items-center gap-2 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
          <span>Theme</span>
          <Select
            value={presentation.theme ?? "light"}
            onValueChange={(value) => onChangePresentation({ theme: value as ReaderTheme })}
          >
            <SelectTrigger aria-label="Theme" className={COMPACT_TRIGGER_CLASS}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="system">System</SelectItem>
              <SelectItem value="light">Light</SelectItem>
              <SelectItem value="dark">Dark</SelectItem>
              <SelectItem value="sepia">Sepia</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {controls.showFontControls && (
        <>
          <div className="inline-flex items-center gap-2 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
            <Label htmlFor="reader-settings-font-size" className="font-normal text-inherit">
              Font size
            </Label>
            <Input
              id="reader-settings-font-size"
              aria-label="Font size"
              type="number"
              min={10}
              max={40}
              step={1}
              className={COMPACT_INPUT_CLASS}
              value={presentation.fontSize ?? 16}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (Number.isFinite(value)) {
                  onChangePresentation({ fontSize: value });
                }
              }}
            />
          </div>

          <div className="inline-flex items-center gap-2 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
            <Label htmlFor="reader-settings-line-height" className="font-normal text-inherit">
              Line height
            </Label>
            <Input
              id="reader-settings-line-height"
              aria-label="Line height"
              type="number"
              min={1}
              max={3}
              step={0.1}
              className={COMPACT_INPUT_CLASS}
              value={presentation.lineHeight ?? 1.5}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (Number.isFinite(value)) {
                  onChangePresentation({ lineHeight: value });
                }
              }}
            />
          </div>

          <div className="inline-flex items-center gap-2 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
            <Label htmlFor="reader-settings-margins" className="font-normal text-inherit">
              Margins
            </Label>
            <Input
              id="reader-settings-margins"
              aria-label="Margins"
              type="number"
              min={0}
              max={96}
              step={4}
              className={COMPACT_INPUT_CLASS}
              value={presentation.margins ?? 16}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (Number.isFinite(value)) {
                  onChangePresentation({ margins: value });
                }
              }}
            />
          </div>
        </>
      )}

      {controls.showZoomControls && (
        <div className="inline-flex items-center gap-2 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
          <span>Zoom</span>
          <Select
            value={zoom.mode === "custom" ? String(zoom.scale) : zoom.mode}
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
            <SelectTrigger aria-label="Zoom" className={COMPACT_TRIGGER_CLASS}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="fit-width">Fit width</SelectItem>
              <SelectItem value="fit-page">Fit page</SelectItem>
              <SelectItem value="0.75">75%</SelectItem>
              <SelectItem value="1">100%</SelectItem>
              <SelectItem value="1.25">125%</SelectItem>
              <SelectItem value="1.5">150%</SelectItem>
              <SelectItem value="2">200%</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}
    </fieldset>
  );
}
