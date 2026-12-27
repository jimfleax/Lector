import { describe, expect, it } from "vitest";
import { CreateExportRequestSchema, ExportJobSchema, ExportManifestSchema } from "./export.js";

describe("export contracts", () => {
  it("validates export job and manifest enforcing excludesCommercialBinaries: true", () => {
    const counts = {
      books: 3,
      collections: 1,
      progress: 3,
      annotations: 10,
      vocabulary: 5,
      reviews: 2,
      goals: 1,
      sessions: 12,
    };

    const job = {
      publicId: "11111111-1111-4111-8111-111111111111",
      state: "completed",
      counts,
      byteSize: 2048,
      excludesCommercialBinaries: true,
      includeAiHistory: false,
      createdAt: "2026-12-28T00:00:00.000Z",
      completedAt: "2026-12-28T00:00:02.000Z",
    };

    expect(ExportJobSchema.safeParse(job).success).toBe(true);
    expect(ExportJobSchema.safeParse({ ...job, excludesCommercialBinaries: false }).success).toBe(
      false,
    );

    expect(
      ExportManifestSchema.safeParse({
        formatVersion: "2026-12-v1",
        exportedAt: "2026-12-28T00:00:00.000Z",
        jobId: "11111111-1111-4111-8111-111111111111",
        excludesCommercialBinaries: true,
        includeAiHistory: false,
        counts,
        files: ["manifest.json", "README.md", "books.json"],
      }).success,
    ).toBe(true);
  });

  it("defaults CreateExportRequestSchema includeAiHistory to false", () => {
    expect(CreateExportRequestSchema.parse({})).toEqual({ includeAiHistory: false });
    expect(CreateExportRequestSchema.safeParse({ includeAiHistory: true }).success).toBe(true);
    expect(CreateExportRequestSchema.safeParse({ includeCommercialBinaries: true }).success).toBe(
      false,
    );
  });
});
