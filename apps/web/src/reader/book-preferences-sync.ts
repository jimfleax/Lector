import type {
  BookPreferences,
  BookReadingSpeedDto,
  BookTheme,
  UpdateBookPreferencesRequest,
} from "@lector/contracts";
import type { ReaderPresentationSettings, ReadingSpeedSnapshot } from "@lector/reader-core";
import type { LibraryApiClient } from "../library/api.js";
import { READER_PRESENTATION_BOUNDS, clampNumber, isValidWpm } from "./reader-ui-constants.js";
import type { ReaderThemeId } from "./reader-themes.js";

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
    payload.fontSize = clampNumber(
      presentation.fontSize,
      READER_PRESENTATION_BOUNDS.fontSize.min,
      READER_PRESENTATION_BOUNDS.fontSize.max,
    );
  }
  if (typeof presentation.lineHeight === "number" && Number.isFinite(presentation.lineHeight)) {
    payload.lineHeight = clampNumber(
      presentation.lineHeight,
      READER_PRESENTATION_BOUNDS.lineHeight.min,
      READER_PRESENTATION_BOUNDS.lineHeight.max,
    );
  }
  if (typeof presentation.margins === "number" && Number.isFinite(presentation.margins)) {
    payload.margin = clampNumber(
      presentation.margins,
      READER_PRESENTATION_BOUNDS.margins.min,
      READER_PRESENTATION_BOUNDS.margins.max,
    );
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

export function toContractReadingSpeed(
  snapshot: ReadingSpeedSnapshot | null | undefined,
): BookReadingSpeedDto | null {
  if (!snapshot) {
    return null;
  }
  const parsedTime = Date.parse(snapshot.updatedAt);
  const updatedAt = Number.isFinite(parsedTime)
    ? new Date(parsedTime).toISOString()
    : new Date().toISOString();
  return {
    emaWpm: isValidWpm(snapshot.emaWpm) ? snapshot.emaWpm : null,
    recentWpms: snapshot.recentWpms.filter(isValidWpm).slice(-20),
    sampleCount: Math.max(0, Math.floor(snapshot.sampleCount)),
    globalBaselineWpm: isValidWpm(snapshot.globalBaselineWpm) ? snapshot.globalBaselineWpm : null,
    updatedAt,
  };
}

export function fromContractReadingSpeed(
  dto: BookReadingSpeedDto | null | undefined,
): ReadingSpeedSnapshot | null {
  if (!dto) {
    return null;
  }
  return {
    emaWpm: isValidWpm(dto.emaWpm) ? dto.emaWpm : null,
    recentWpms: dto.recentWpms.filter(isValidWpm).slice(-20),
    sampleCount: Math.max(0, Math.floor(dto.sampleCount)),
    globalBaselineWpm: isValidWpm(dto.globalBaselineWpm) ? dto.globalBaselineWpm : null,
    updatedAt: dto.updatedAt,
  };
}

export interface ReadingSpeedMergeResult {
  readonly winner: "local" | "remote" | "none";
  readonly snapshot: ReadingSpeedSnapshot | null;
}

export function pickNewerReadingSpeedSnapshot(
  local: ReadingSpeedSnapshot | null | undefined,
  remote: ReadingSpeedSnapshot | null | undefined,
): ReadingSpeedMergeResult {
  if (!local && !remote) {
    return { winner: "none", snapshot: null };
  }
  if (!local && remote) {
    return { winner: "remote", snapshot: remote };
  }
  if (local && !remote) {
    return { winner: "local", snapshot: local };
  }
  const localMs = Date.parse((local as ReadingSpeedSnapshot).updatedAt);
  const remoteMs = Date.parse((remote as ReadingSpeedSnapshot).updatedAt);
  if (Number.isFinite(remoteMs) && (!Number.isFinite(localMs) || remoteMs > localMs)) {
    return { winner: "remote", snapshot: remote as ReadingSpeedSnapshot };
  }
  return { winner: "local", snapshot: local as ReadingSpeedSnapshot };
}

export async function syncReadingSpeedToServer(
  api: Pick<LibraryApiClient, "updateBookPreferences">,
  bookId: string,
  snapshot: ReadingSpeedSnapshot | null,
): Promise<boolean> {
  return syncBookPreferencesToServer(api, bookId, {
    readingSpeed: toContractReadingSpeed(snapshot),
  });
}
