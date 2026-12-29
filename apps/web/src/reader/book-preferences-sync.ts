import type { BookPreferences, BookTheme, UpdateBookPreferencesRequest } from "@lector/contracts";
import type { ReaderPresentationSettings } from "@lector/reader-core";
import type { LibraryApiClient } from "../library/api.js";
import type { ReaderThemeId } from "./reader-themes.js";

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function toBookTheme(theme: ReaderThemeId): BookTheme {
  switch (theme) {
    case "sepia-paper":
      return "sepia";
    case "matte-charcoal":
    case "night-amber":
      return "dark";
    case "warm-paper":
    case "crisp-daylight":
    case "soft-sage":
      return "light";
  }
}

export function fromBookTheme(
  theme: BookTheme | undefined,
  prefersDark: boolean,
): ReaderThemeId | undefined {
  if (theme === undefined) {
    return undefined;
  }
  switch (theme) {
    case "sepia":
      return "sepia-paper";
    case "dark":
      return "matte-charcoal";
    case "light":
      return "warm-paper";
    case "system":
      return prefersDark ? "matte-charcoal" : "warm-paper";
  }
}

export function toUpdateBookPreferencesPayload(
  presentation: ReaderPresentationSettings,
  theme?: ReaderThemeId,
  fontFamily?: string,
): UpdateBookPreferencesRequest {
  const payload: {
    layout?: "paginated" | "scroll";
    fontFamily?: string;
    fontSize?: number;
    lineHeight?: number;
    margin?: number;
    theme?: BookTheme;
  } = {};

  if (presentation.layout === "paginated" || presentation.layout === "scroll") {
    payload.layout = presentation.layout;
  }
  if (fontFamily !== undefined && fontFamily.trim().length > 0) {
    payload.fontFamily = fontFamily.trim().slice(0, 120);
  }
  if (typeof presentation.fontSize === "number" && Number.isFinite(presentation.fontSize)) {
    payload.fontSize = clamp(presentation.fontSize, 8, 72);
  }
  if (typeof presentation.lineHeight === "number" && Number.isFinite(presentation.lineHeight)) {
    payload.lineHeight = clamp(presentation.lineHeight, 1, 3);
  }
  if (typeof presentation.margins === "number" && Number.isFinite(presentation.margins)) {
    payload.margin = clamp(presentation.margins, 0, 120);
  }
  if (theme !== undefined) {
    payload.theme = toBookTheme(theme);
  }

  return payload;
}

export function toPresentationPatch(
  prefs: BookPreferences,
  prefersDark: boolean,
): Partial<ReaderPresentationSettings> {
  const theme = fromBookTheme(prefs.theme, prefersDark);
  return {
    ...(prefs.layout !== undefined ? { layout: prefs.layout } : {}),
    ...(prefs.fontSize !== undefined ? { fontSize: prefs.fontSize } : {}),
    ...(prefs.lineHeight !== undefined ? { lineHeight: prefs.lineHeight } : {}),
    ...(prefs.margin !== undefined ? { margins: prefs.margin } : {}),
    ...(theme !== undefined ? { theme } : {}),
  };
}

export async function syncBookPreferencesToServer(
  api: Pick<LibraryApiClient, "updateBookPreferences">,
  bookId: string,
  payload: UpdateBookPreferencesRequest,
): Promise<boolean> {
  if (Object.keys(payload).length === 0) {
    return false;
  }
  try {
    await api.updateBookPreferences(bookId, payload);
    return true;
  } catch {
    return false;
  }
}
