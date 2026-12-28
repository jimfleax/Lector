import type {
  PdfZoomMode,
  ReaderCapabilities,
  ReaderLayoutMode,
  ReaderPresentationSettings,
  ReaderTheme,
} from "@lector/reader-core";
import { deriveControlVisibility } from "./useReaderController.js";

export interface ReaderSettingsPanelProps {
  readonly capabilities: ReaderCapabilities;
  readonly presentation: ReaderPresentationSettings;
  readonly zoom: PdfZoomMode;
  readonly onChangePresentation: (settings: ReaderPresentationSettings) => void;
  readonly onChangeZoom: (zoom: PdfZoomMode) => void;
}

const CONTROL_FIELD_CLASS =
  "h-8 rounded-[9px] border border-[var(--border)] bg-[var(--background)] px-2.5 font-sans text-[0.8125rem] tabular-nums text-[var(--foreground)] outline-none transition-[border-color,box-shadow] duration-150 focus-visible:border-[var(--ns-accent)]/50 focus-visible:ring-2 focus-visible:ring-[var(--ns-accent)]/20";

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
      className="m-0 flex flex-wrap items-center gap-x-5 gap-y-2.5 rounded-[14px] border-0 bg-[var(--surface-soft)] px-3.5 py-2.5"
    >
      <legend className="float-left mr-1 font-sans text-[0.75rem] font-medium uppercase tracking-[0.06em] text-[var(--muted-foreground)]">
        Settings
      </legend>

      {controls.showLayoutToggle && (
        <label className="inline-flex items-center gap-2 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
          <span>Layout</span>
          <select
            aria-label="Layout"
            className={CONTROL_FIELD_CLASS}
            value={presentation.layout ?? "paginated"}
            onChange={(event) =>
              onChangePresentation({ layout: event.target.value as ReaderLayoutMode })
            }
          >
            <option value="paginated">Paginated</option>
            <option value="scroll">Scroll</option>
          </select>
        </label>
      )}

      {controls.showThemeControl && (
        <label className="inline-flex items-center gap-2 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
          <span>Theme</span>
          <select
            aria-label="Theme"
            className={CONTROL_FIELD_CLASS}
            value={presentation.theme ?? "light"}
            onChange={(event) => onChangePresentation({ theme: event.target.value as ReaderTheme })}
          >
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
            <option value="sepia">Sepia</option>
          </select>
        </label>
      )}

      {controls.showFontControls && (
        <>
          <label className="inline-flex items-center gap-2 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
            <span>Font size</span>
            <input
              aria-label="Font size"
              type="number"
              min={10}
              max={40}
              step={1}
              className={`${CONTROL_FIELD_CLASS} w-16`}
              value={presentation.fontSize ?? 16}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (Number.isFinite(value)) {
                  onChangePresentation({ fontSize: value });
                }
              }}
            />
          </label>

          <label className="inline-flex items-center gap-2 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
            <span>Line height</span>
            <input
              aria-label="Line height"
              type="number"
              min={1}
              max={3}
              step={0.1}
              className={`${CONTROL_FIELD_CLASS} w-16`}
              value={presentation.lineHeight ?? 1.5}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (Number.isFinite(value)) {
                  onChangePresentation({ lineHeight: value });
                }
              }}
            />
          </label>

          <label className="inline-flex items-center gap-2 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
            <span>Margins</span>
            <input
              aria-label="Margins"
              type="number"
              min={0}
              max={96}
              step={4}
              className={`${CONTROL_FIELD_CLASS} w-16`}
              value={presentation.margins ?? 16}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (Number.isFinite(value)) {
                  onChangePresentation({ margins: value });
                }
              }}
            />
          </label>
        </>
      )}

      {controls.showZoomControls && (
        <label className="inline-flex items-center gap-2 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
          <span>Zoom</span>
          <select
            aria-label="Zoom"
            className={CONTROL_FIELD_CLASS}
            value={zoom.mode === "custom" ? String(zoom.scale) : zoom.mode}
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
          >
            <option value="fit-width">Fit width</option>
            <option value="fit-page">Fit page</option>
            <option value="0.75">75%</option>
            <option value="1">100%</option>
            <option value="1.25">125%</option>
            <option value="1.5">150%</option>
            <option value="2">200%</option>
          </select>
        </label>
      )}
    </fieldset>
  );
}
