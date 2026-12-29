import type { BookPreferences } from "@lector/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  fromBookTheme,
  fromContractReadingSpeed,
  pickNewerReadingSpeedSnapshot,
  syncBookPreferencesToServer,
  toBookTheme,
  toContractReadingSpeed,
  toPresentationPatch,
  toUpdateBookPreferencesPayload,
} from "./book-preferences-sync.js";

describe("book-preferences-sync", () => {
  it("maps ReaderThemeId to BookTheme and back cleanly", () => {
    expect(toBookTheme("warm-paper")).toBe("light");
    expect(toBookTheme("crisp-daylight")).toBe("light");
    expect(toBookTheme("sepia-paper")).toBe("sepia");
    expect(toBookTheme("soft-sage")).toBe("light");
    expect(toBookTheme("matte-charcoal")).toBe("dark");
    expect(toBookTheme("night-amber")).toBe("dark");

    expect(fromBookTheme("light", false)).toBe("warm-paper");
    expect(fromBookTheme("sepia", false)).toBe("sepia-paper");
    expect(fromBookTheme("dark", false)).toBe("matte-charcoal");
    expect(fromBookTheme("system", false)).toBe("warm-paper");
    expect(fromBookTheme("system", true)).toBe("matte-charcoal");
    expect(fromBookTheme(undefined, false)).toBeUndefined();
  });

  it("builds strict UpdateBookPreferencesRequest payload within contract bounds", () => {
    const payload = toUpdateBookPreferencesPayload(
      {
        layout: "scroll",
        fontSize: 20,
        lineHeight: 1.75,
        margins: 36,
      },
      "sepia-paper",
      "Literata",
    );

    expect(payload).toEqual({
      layout: "scroll",
      fontFamily: "Literata",
      fontSize: 20,
      lineHeight: 1.75,
      margin: 36,
      theme: "sepia",
    });

    const clamped = toUpdateBookPreferencesPayload(
      {
        fontSize: 120,
        lineHeight: 0.2,
        margins: 250,
      },
      "matte-charcoal",
    );

    expect(clamped).toEqual({
      fontSize: 72,
      lineHeight: 1,
      margin: 120,
      theme: "dark",
    });
  });

  it("converts server BookPreferences DTO into ReaderPresentationSettings patch", () => {
    const serverPrefs: BookPreferences = {
      bookId: "11111111-1111-4111-8111-111111111111",
      format: "epub",
      layout: "paginated",
      fontFamily: "EB Garamond",
      fontSize: 19,
      lineHeight: 1.6,
      margin: 28,
      theme: "sepia",
      updatedAt: "2026-12-29T09:00:00.000Z",
    };

    expect(toPresentationPatch(serverPrefs, false)).toEqual({
      layout: "paginated",
      fontSize: 19,
      lineHeight: 1.6,
      margins: 28,
      theme: "sepia-paper",
    });
  });

  it("persists preferences to the server and handles errors gracefully", async () => {
    const updateBookPreferences = vi.fn(async () => ({
      bookId: "11111111-1111-4111-8111-111111111111",
      format: "epub" as const,
      updatedAt: "2026-12-29T09:00:00.000Z",
    }));

    const ok = await syncBookPreferencesToServer(
      { updateBookPreferences },
      "11111111-1111-4111-8111-111111111111",
      { fontSize: 18, theme: "dark" },
    );

    expect(ok).toBe(true);
    expect(updateBookPreferences).toHaveBeenCalledWith("11111111-1111-4111-8111-111111111111", {
      fontSize: 18,
      theme: "dark",
    });

    const failingApi = {
      updateBookPreferences: vi.fn(async () => {
        throw new Error("Network down");
      }),
    };

    const failed = await syncBookPreferencesToServer(
      failingApi,
      "11111111-1111-4111-8111-111111111111",
      { fontSize: 18 },
    );
    expect(failed).toBe(false);
  });

  it("converts and merges ReadingSpeedSnapshot across devices using updatedAt timestamps", () => {
    const older = {
      emaWpm: 240,
      recentWpms: [235, 245],
      sampleCount: 2,
      globalBaselineWpm: 238,
      updatedAt: "2026-12-29T08:00:00.000Z",
    };
    const newer = {
      emaWpm: 278.5,
      recentWpms: [270, 280, 285],
      sampleCount: 3,
      globalBaselineWpm: 265,
      updatedAt: "2026-12-29T10:00:00.000Z",
    };

    const dto = toContractReadingSpeed(newer);
    expect(dto).toEqual(newer);
    expect(fromContractReadingSpeed(dto)).toEqual(newer);
    expect(fromContractReadingSpeed(null)).toBeNull();
    expect(toContractReadingSpeed(null)).toBeNull();

    expect(pickNewerReadingSpeedSnapshot(older, newer)).toEqual({
      winner: "remote",
      snapshot: newer,
    });
    expect(pickNewerReadingSpeedSnapshot(newer, older)).toEqual({
      winner: "local",
      snapshot: newer,
    });
    expect(pickNewerReadingSpeedSnapshot(null, older)).toEqual({
      winner: "remote",
      snapshot: older,
    });
    expect(pickNewerReadingSpeedSnapshot(older, null)).toEqual({
      winner: "local",
      snapshot: older,
    });
  });
});
