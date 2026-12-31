import { describe, expect, it } from "vitest";
import {
  BACKUP_RETENTION_DISCLOSURE,
  canTransitionDeletionStepStatus,
  computeDeletionJobState,
  createInitialDeletionSteps,
  DELETION_STEPS,
  getNextRunnableDeletionStep,
  LOCAL_CLEANUP_INSTRUCTIONS,
} from "./deletion.js";

describe("deletion domain", () => {
  it("preserves exact ordered deletion steps", () => {
    expect(DELETION_STEPS).toEqual([
      "sessions",
      "ai_private_cache",
      "sync_state",
      "drive_managed_files",
      "drive_revoke",
      "user_data",
      "identity_and_user",
    ]);
  });

  it("skips drive_managed_files unless explicit separate confirmation is true", () => {
    const defaultSteps = createInitialDeletionSteps(false);
    const defaultDrive = defaultSteps.find((step) => step.name === "drive_managed_files");
    expect(defaultDrive?.status).toBe("skipped");

    const confirmedSteps = createInitialDeletionSteps(true);
    const confirmedDrive = confirmedSteps.find((step) => step.name === "drive_managed_files");
    expect(confirmedDrive?.status).toBe("pending");
  });

  it("enforces monotonic step transitions", () => {
    expect(canTransitionDeletionStepStatus("pending", "in_progress")).toBe(true);
    expect(canTransitionDeletionStepStatus("in_progress", "completed")).toBe(true);
    expect(canTransitionDeletionStepStatus("in_progress", "failed")).toBe(true);
    expect(canTransitionDeletionStepStatus("failed", "in_progress")).toBe(true);
    expect(canTransitionDeletionStepStatus("completed", "pending")).toBe(false);
    expect(canTransitionDeletionStepStatus("completed", "failed")).toBe(false);
    expect(canTransitionDeletionStepStatus("skipped", "in_progress")).toBe(false);
  });

  it("selects next runnable step and computes overall job state", () => {
    const steps = createInitialDeletionSteps(false).map((step) =>
      step.name === "sessions"
        ? { ...step, status: "completed" as const }
        : step.name === "ai_private_cache"
          ? { ...step, status: "failed" as const, attempts: 1, lastErrorCode: "TEMP" }
          : step,
    );
    expect(getNextRunnableDeletionStep(steps)).toBe("ai_private_cache");
    expect(computeDeletionJobState(steps)).toBe("failed");

    const done = createInitialDeletionSteps(false).map((step) =>
      step.status === "skipped" ? step : { ...step, status: "completed" as const },
    );
    expect(getNextRunnableDeletionStep(done)).toBeNull();
    expect(computeDeletionJobState(done)).toBe("completed");
  });

  it("provides backup retention disclosure and local cleanup instructions", () => {
    expect(BACKUP_RETENTION_DISCLOSURE.length).toBeGreaterThan(20);
    expect(LOCAL_CLEANUP_INSTRUCTIONS.length).toBeGreaterThanOrEqual(2);
  });
});
