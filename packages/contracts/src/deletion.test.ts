import { describe, expect, it } from "vitest";
import {
  DeletionJobSchema,
  ResumeDeletionRequestSchema,
  StartDeletionRequestSchema,
} from "./deletion.js";

describe("deletion contracts", () => {
  it("requires explicit confirmAccountDeletion: true and defaults Drive delete to false", () => {
    expect(StartDeletionRequestSchema.parse({ confirmAccountDeletion: true })).toEqual({
      confirmAccountDeletion: true,
      confirmDeleteManagedDriveFiles: false,
    });
    expect(StartDeletionRequestSchema.safeParse({ confirmAccountDeletion: false }).success).toBe(
      false,
    );
    expect(
      StartDeletionRequestSchema.safeParse({
        confirmAccountDeletion: true,
        confirmDeleteManagedDriveFiles: true,
      }).success,
    ).toBe(true);
  });

  it("validates resume request and deletion job DTO", () => {
    expect(ResumeDeletionRequestSchema.safeParse({}).success).toBe(true);
    expect(
      ResumeDeletionRequestSchema.safeParse({
        resumeToken: "tok_1234567890abcdef",
        confirmDeleteManagedDriveFiles: false,
      }).success,
    ).toBe(true);

    expect(
      DeletionJobSchema.safeParse({
        publicId: "11111111-1111-4111-8111-111111111111",
        state: "in_progress",
        confirmDeleteManagedDriveFiles: false,
        steps: [
          {
            name: "sessions",
            status: "completed",
            attempts: 1,
            completedAt: "2026-12-28T00:00:01.000Z",
          },
          {
            name: "drive_managed_files",
            status: "skipped",
            attempts: 0,
          },
        ],
        createdAt: "2026-12-28T00:00:00.000Z",
        updatedAt: "2026-12-28T00:00:01.000Z",
      }).success,
    ).toBe(true);
  });
});
