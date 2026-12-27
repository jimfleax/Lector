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
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: "0.75rem",
        alignItems: "center",
        border: "1px solid #d4d4d8",
        borderRadius: 6,
        padding: "0.5rem 0.75rem",
        margin: "0.5rem 0",
      }}
    >
      <legend style={{ fontSize: "0.85rem", fontWeight: 600 }}>Settings</legend>

      {controls.showLayoutToggle && (
        <label style={{ display: "inline-flex", gap: "0.35rem", alignItems: "center" }}>
          <span>Layout</span>
          <select
            aria-label="Layout"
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
        <label style={{ display: "inline-flex", gap: "0.35rem", alignItems: "center" }}>
          <span>Theme</span>
          <select
            aria-label="Theme"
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
          <label style={{ display: "inline-flex", gap: "0.35rem", alignItems: "center" }}>
            <span>Font size</span>
            <input
              aria-label="Font size"
              type="number"
              min={10}
              max={40}
              step={1}
              value={presentation.fontSize ?? 16}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (Number.isFinite(value)) {
                  onChangePresentation({ fontSize: value });
                }
              }}
              style={{ width: "4rem" }}
            />
          </label>

          <label style={{ display: "inline-flex", gap: "0.35rem", alignItems: "center" }}>
            <span>Line height</span>
            <input
              aria-label="Line height"
              type="number"
              min={1}
              max={3}
              step={0.1}
              value={presentation.lineHeight ?? 1.5}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (Number.isFinite(value)) {
                  onChangePresentation({ lineHeight: value });
                }
              }}
              style={{ width: "4rem" }}
            />
          </label>

          <label style={{ display: "inline-flex", gap: "0.35rem", alignItems: "center" }}>
            <span>Margins</span>
            <input
              aria-label="Margins"
              type="number"
              min={0}
              max={96}
              step={4}
              value={presentation.margins ?? 16}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (Number.isFinite(value)) {
                  onChangePresentation({ margins: value });
                }
              }}
              style={{ width: "4rem" }}
            />
          </label>
        </>
      )}

      {controls.showZoomControls && (
        <label style={{ display: "inline-flex", gap: "0.35rem", alignItems: "center" }}>
          <span>Zoom</span>
          <select
            aria-label="Zoom"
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
