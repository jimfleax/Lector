/**
 * @lector/reader-core — Canonical reader theme palettes, legacy resolution,
 * and CSS-injection-safe font family sanitization.
 *
 * RULE: Zero electron, mongoose, hono, persistence, or node:* imports.
 */
import type { ReaderTheme } from "./contracts.js";

export type CanonicalReaderThemeId =
  "warm-paper" | "crisp-daylight" | "sepia-paper" | "soft-sage" | "matte-charcoal" | "night-amber";

export interface ReaderThemePalette {
  readonly id: CanonicalReaderThemeId;
  readonly label: string;
  readonly canvas: string;
  readonly ink: string;
  readonly surface: string;
  readonly muted: string;
  readonly accent: string;
  readonly isDark: boolean;
  readonly contrast: string;
}

export const READER_THEMES: Readonly<Record<CanonicalReaderThemeId, ReaderThemePalette>> = {
  "warm-paper": {
    id: "warm-paper",
    label: "Warm Paper",
    canvas: "#F7F4EE",
    ink: "#2D2B28",
    surface: "#EFECE4",
    muted: "#6B655D",
    accent: "#2E5E73",
    isDark: false,
    contrast: "~12.9:1",
  },
  "crisp-daylight": {
    id: "crisp-daylight",
    label: "Crisp Daylight",
    canvas: "#FFFFFF",
    ink: "#18181B",
    surface: "#F4F4F5",
    muted: "#52525B",
    accent: "#1D4ED8",
    isDark: false,
    contrast: "~17.6:1",
  },
  "sepia-paper": {
    id: "sepia-paper",
    label: "Sepia Paper",
    canvas: "#F4ECD8",
    ink: "#433428",
    surface: "#EBE1C9",
    muted: "#6E5E4D",
    accent: "#7A4E2D",
    isDark: false,
    contrast: "~10.1:1",
  },
  "soft-sage": {
    id: "soft-sage",
    label: "Soft Sage",
    canvas: "#E6EDE4",
    ink: "#243028",
    surface: "#DBE4D8",
    muted: "#526157",
    accent: "#2D5F4B",
    isDark: false,
    contrast: "~11.6:1",
  },
  "matte-charcoal": {
    id: "matte-charcoal",
    label: "Matte Charcoal",
    canvas: "#1A1B1E",
    ink: "#CFCBC3",
    surface: "#23252A",
    muted: "#8F8B82",
    accent: "#7DA8C4",
    isDark: true,
    contrast: "~10.6:1",
  },
  "night-amber": {
    id: "night-amber",
    label: "Night Amber (OLED)",
    canvas: "#090909",
    ink: "#B8AA96",
    surface: "#141312",
    muted: "#82786B",
    accent: "#C48F5A",
    isDark: true,
    contrast: "~8.7:1",
  },
};

export const CANONICAL_READER_THEME_IDS: readonly CanonicalReaderThemeId[] = [
  "warm-paper",
  "crisp-daylight",
  "sepia-paper",
  "soft-sage",
  "matte-charcoal",
  "night-amber",
];

const LEGACY_THEME_MAP: Readonly<Record<string, CanonicalReaderThemeId>> = {
  light: "warm-paper",
  dark: "matte-charcoal",
  sepia: "sepia-paper",
};

/** Resolve any canonical or legacy ReaderTheme into a canonical palette. */
export function resolveReaderTheme(
  theme: ReaderTheme | undefined,
  prefersDark = false,
): ReaderThemePalette {
  if (!theme || theme === "system") {
    return READER_THEMES[prefersDark ? "matte-charcoal" : "warm-paper"];
  }
  if (theme in READER_THEMES) {
    return READER_THEMES[theme as CanonicalReaderThemeId];
  }
  const mapped = LEGACY_THEME_MAP[theme];
  if (mapped) {
    return READER_THEMES[mapped];
  }
  return READER_THEMES[prefersDark ? "matte-charcoal" : "warm-paper"];
}

const FONT_FAMILY_ALLOWLIST_RE = /^[A-Za-z0-9 _-]+$/;
const MAX_FONT_FAMILY_LENGTH = 80;

/**
 * Strictly validate a CSS font-family name against `/^[A-Za-z0-9 _-]+$/`
 * (max 80 chars) to prevent CSS injection into reader stylesheets/iframes.
 */
export function sanitizeFontFamily(raw: string | undefined): string | undefined {
  if (typeof raw !== "string") {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_FONT_FAMILY_LENGTH) {
    return undefined;
  }
  if (!FONT_FAMILY_ALLOWLIST_RE.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}
