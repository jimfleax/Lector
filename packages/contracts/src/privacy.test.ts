import { describe, expect, it } from "vitest";
import { ActivityStatsSummarySchema } from "./activity.js";
import { PrivacySettingsSchema, UpdatePrivacySettingsRequestSchema } from "./privacy.js";
import { PrivacyPreferencesSchema } from "./user.js";

describe("privacy & extended activity contracts", () => {
  it("parses canonical privacy settings and partial patch requests", () => {
    expect(
      PrivacySettingsSchema.parse({
        personalizedHome: true,
        includeAiHistoryInExport: false,
        minimalDiagnosticsOnly: true,
        shareAnonymousCrashReports: false,
      }),
    ).toEqual({
      personalizedHome: true,
      includeAiHistoryInExport: false,
      minimalDiagnosticsOnly: true,
      shareAnonymousCrashReports: false,
    });

    expect(UpdatePrivacySettingsRequestSchema.safeParse({ personalizedHome: false }).success).toBe(
      true,
    );
    expect(UpdatePrivacySettingsRequestSchema.safeParse({ unknownFlag: true }).success).toBe(false);
  });

  it("keeps user.ts PrivacyPreferencesSchema backward-compatible with legacy keys", () => {
    expect(
      PrivacyPreferencesSchema.safeParse({
        personalizedHome: false,
        legacyToggle: true,
      }).success,
    ).toBe(true);
  });

  it("extends ActivityStatsSummarySchema with optional Phase 7 breakdown fields", () => {
    const base = {
      totalDurationMs: 120000,
      totalSessions: 2,
      totalPagesRead: 15,
      totalProgressDelta: 0.25,
      activeDays: 2,
      currentStreakDays: 2,
      dailyBuckets: [],
      goalProgress: {},
    };
    expect(ActivityStatsSummarySchema.safeParse(base).success).toBe(true);
    expect(
      ActivityStatsSummarySchema.safeParse({
        ...base,
        longestStreakDays: 5,
        avgDailyMinutes: 12.5,
        formatBreakdown: [{ format: "epub", durationMs: 120000, sessionCount: 2, pagesRead: 15 }],
        bookBreakdown: [
          {
            bookId: "11111111-1111-4111-8111-111111111111",
            title: "Pride and Prejudice",
            format: "epub",
            durationMs: 120000,
            sessionCount: 2,
            pagesRead: 15,
          },
        ],
      }).success,
    ).toBe(true);
  });
});
