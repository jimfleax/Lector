import {
  CANONICAL_READER_THEME_IDS,
  CANONICAL_READER_THEME_IDS as READER_THEME_IDS,
  READER_THEMES,
  type CanonicalReaderThemeId,
  type ReaderTheme,
  type ReaderThemePalette,
  resolveReaderTheme,
} from "@lector/reader-core";
import type { ReaderThemeCssProperties } from "../theme/reader-theme-types.js";

export {
  CANONICAL_READER_THEME_IDS,
  READER_THEME_IDS,
  READER_THEMES,
  resolveReaderTheme,
  type CanonicalReaderThemeId,
  type ReaderThemeCssProperties,
  type ReaderThemePalette,
};

export type ReaderThemeId = CanonicalReaderThemeId;

function hexToRgba(hex: string, alpha: number): string {
  const normalized = hex.replace(/^#/, "");
  const r = Number.parseInt(normalized.slice(0, 2), 16);
  const g = Number.parseInt(normalized.slice(2, 4), 16);
  const b = Number.parseInt(normalized.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return hex;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Derive inline CSS custom properties for the reader surface from the
 * canonical palette resolved by `@lector/reader-core`.
 */
export function getReaderThemeCssVars(
  theme: ReaderTheme | undefined,
  prefersDark = false,
): ReaderThemeCssProperties {
  const palette = resolveReaderTheme(theme, prefersDark);
  return {
    "--reader-canvas": palette.canvas,
    "--reader-ink": palette.ink,
    "--reader-surface": palette.surface,
    "--reader-muted": palette.muted,
    "--reader-accent": palette.accent,
    "--reader-accent-soft": hexToRgba(palette.accent, palette.isDark ? 0.2 : 0.14),
    "--reader-accent-ring": hexToRgba(palette.accent, palette.isDark ? 0.42 : 0.3),
    "--reader-border": hexToRgba(palette.ink, palette.isDark ? 0.16 : 0.12),
  };
}
