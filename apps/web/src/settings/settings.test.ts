import type { DeletionStatusData, ExportJob, PrivacySettings } from "@lector/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ContextMenuProvider } from "@/components/ui/context-menu.js";
import { DeleteAccountPanel } from "./DeleteAccountPanel.js";

function renderWithMenu(node: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(ContextMenuProvider, null, node));
}
import { ExportPanel } from "./ExportPanel.js";
import { OfflineRetentionPanel } from "./OfflineRetentionPanel.js";
import { PrivacyPanel } from "./PrivacyPanel.js";
import { SettingsView } from "./SettingsView.js";
import {
  DELETION_RESUME_TOKEN_HEADER,
  SettingsApiError,
  createSettingsApiClient,
} from "./settings-api.js";

const REQ_ID = "00000000-0000-4000-8000-000000000003";
const JOB_ID = "33333333-3333-4333-8333-333333333333";
const EXPORT_JOB_ID = "44444444-4444-4444-8444-444444444444";
const ISO_NOW = "2026-12-28T00:00:00.000Z";

const PRIVACY: PrivacySettings = {
  personalizedHome: true,
  includeAiHistoryInExport: false,
  minimalDiagnosticsOnly: true,
  shareAnonymousCrashReports: false,
};

const EXPORT_JOBS: ExportJob[] = [
  {
    publicId: EXPORT_JOB_ID,
    state: "completed",
    counts: {
      books: 4,
      collections: 1,
      progress: 4,
      annotations: 10,
      vocabulary: 5,
      reviews: 2,
      goals: 1,
      sessions: 8,
    },
    byteSize: 2048,
    excludesCommercialBinaries: true,
    includeAiHistory: false,
    createdAt: ISO_NOW,
    completedAt: ISO_NOW,
  },
];

const FAILED_DELETION_STATUS: DeletionStatusData = {
  job: {
    publicId: JOB_ID,
    state: "failed",
    confirmDeleteManagedDriveFiles: false,
    steps: [
      { name: "sessions", status: "completed", attempts: 1, completedAt: ISO_NOW },
      { name: "drive_revoke", status: "failed", attempts: 1, lastErrorCode: "DRIVE_TIMEOUT" },
      { name: "drive_managed_files", status: "pending", attempts: 0 },
    ],
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
  },
  backupRetentionDisclosure: "Encrypted backups expire within 30 days.",
  localCleanupInstructions: ["Clear browser storage to remove cached book copies."],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("settings-api", () => {
  it("sends X-CSRF-Token on PATCH /users/me/privacy", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ data: PRIVACY, meta: { requestId: REQ_ID } }));
    const client = createSettingsApiClient({
      fetchFn,
      getCookie: (name) => (name === "__Host-lector_csrf" ? "csrf-set-1" : undefined),
    });

    const updated = await client.updatePrivacySettings({ personalizedHome: true });
    expect(updated).toEqual(PRIVACY);

    const call = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe("/api/v1/users/me/privacy");
    expect(call[1].method).toBe("PATCH");
    expect((call[1].headers as Headers).get("X-CSRF-Token")).toBe("csrf-set-1");
  });

  it("downloads export ZIP as Blob and extracts X-Export-Job-Id", async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response(new Uint8Array([80, 75, 3, 4]), {
          status: 200,
          headers: {
            "Content-Type": "application/zip",
            "X-Export-Job-Id": EXPORT_JOB_ID,
            "Content-Disposition": 'attachment; filename="lector-export.zip"',
          },
        }),
    );

    const client = createSettingsApiClient({
      fetchFn,
      getCookie: (name) => (name === "__Host-lector_csrf" ? "csrf-exp-1" : undefined),
    });

    const result = await client.downloadExportZip();
    expect(result.blob).toBeInstanceOf(Blob);
    expect(result.jobId).toBe(EXPORT_JOB_ID);
    expect(result.filename).toBe("lector-export.zip");

    const call = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe("/api/v1/users/me/export");
    expect(call[1].method).toBe("POST");
    expect((call[1].headers as Headers).get("X-CSRF-Token")).toBe("csrf-exp-1");
  });

  it("sends CSRF on DELETE /users/me and forwards X-Deletion-Resume-Token on status/resume", async () => {
    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/users/me/deletion")) {
        return jsonResponse({ data: FAILED_DELETION_STATUS, meta: { requestId: REQ_ID } });
      }
      return jsonResponse({
        data: {
          job: FAILED_DELETION_STATUS.job,
          deletionResumeToken: "resume-tok-123456",
          backupRetentionDisclosure: FAILED_DELETION_STATUS.backupRetentionDisclosure,
          localCleanupInstructions: FAILED_DELETION_STATUS.localCleanupInstructions,
        },
        meta: { requestId: REQ_ID },
      });
    });

    const client = createSettingsApiClient({
      fetchFn,
      getCookie: (name) => (name === "__Host-lector_csrf" ? "csrf-del-1" : undefined),
    });

    const started = await client.startAccountDeletion({
      confirmAccountDeletion: true,
      confirmDeleteManagedDriveFiles: false,
    });
    expect(started.deletionResumeToken).toBe("resume-tok-123456");

    await client.getDeletionStatus("resume-tok-123456");
    await client.resumeAccountDeletion("resume-tok-123456");

    const startCall = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(startCall[0]).toBe("/api/v1/users/me");
    expect(startCall[1].method).toBe("DELETE");
    expect((startCall[1].headers as Headers).get("X-CSRF-Token")).toBe("csrf-del-1");

    const statusCall = fetchFn.mock.calls[1] as unknown as [string, RequestInit];
    expect(statusCall[0]).toBe("/api/v1/users/me/deletion");
    expect((statusCall[1].headers as Headers).get(DELETION_RESUME_TOKEN_HEADER)).toBe(
      "resume-tok-123456",
    );

    const resumeCall = fetchFn.mock.calls[2] as unknown as [string, RequestInit];
    expect(resumeCall[0]).toBe("/api/v1/users/me/deletion/resume");
    expect(resumeCall[1].method).toBe("POST");
    expect((resumeCall[1].headers as Headers).get("X-CSRF-Token")).toBe("csrf-del-1");
    expect((resumeCall[1].headers as Headers).get(DELETION_RESUME_TOKEN_HEADER)).toBe(
      "resume-tok-123456",
    );
  });

  it("throws SettingsApiError on error response", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({ error: { code: "FORBIDDEN", message: "Denied", requestId: REQ_ID } }, 403),
    );
    const client = createSettingsApiClient({ fetchFn });
    await expect(client.getPrivacySettings()).rejects.toBeInstanceOf(SettingsApiError);
  });
});

describe("Settings components", () => {
  it("renders all 4 canonical privacy toggles with friendly labels in PrivacyPanel", () => {
    const html = renderWithMenu(
      createElement(PrivacyPanel, {
        settings: PRIVACY,
        onSave: () => undefined,
      }),
    );

    expect(html).toContain('name="personalizedHome"');
    expect(html).toContain('name="includeAiHistoryInExport"');
    expect(html).toContain('name="minimalDiagnosticsOnly"');
    expect(html).toContain('name="shareAnonymousCrashReports"');
    expect(html).toContain('data-slot="switch"');
    expect(html).toContain('role="switch"');
    expect(html).toContain("Personalized home screen");
    expect(html).toContain("Include AI lookup history in downloads");
    expect(html).toContain("Essential checks only");
    expect(html).toContain("Share anonymous crash reports");
    expect(html).toContain("Save changes");
    expect(html).toContain('aria-describedby="privacy-personalizedHome-description"');
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled/);
  });

  it("renders friendly export copy, download button, formatted size, and date in ExportPanel", () => {
    const html = renderWithMenu(
      createElement(ExportPanel, {
        jobs: EXPORT_JOBS,
        lastJobId: EXPORT_JOB_ID,
        onDownload: () => undefined,
      }),
    );

    expect(html).toContain('data-slot="table"');
    expect(html).toContain("Your actual book files are not included.");
    expect(html).toContain("Download my data");
    expect(html).toContain("Your latest download is ready.");
    expect(html).not.toContain(EXPORT_JOB_ID);
    expect(html).toContain("Ready");
    expect(html).toContain("2.0 KB");
    expect(html).not.toContain(ISO_NOW);
  });

  it("renders separate unchecked-by-default Drive checkbox, backup note, friendly failed step, and XSS-safe text", () => {
    const html = renderWithMenu(
      createElement(DeleteAccountPanel, {
        status: {
          ...FAILED_DELETION_STATUS,
          backupRetentionDisclosure: "<script>alert(1)</script> Backups expire in 30 days.",
        },
        deletionResumeToken: "resume-tok-123456",
        onStartDeletion: () => undefined,
        onResumeDeletion: () => undefined,
        onClearLocalData: () => undefined,
      }),
    );

    expect(html).toContain('name="confirmAccountDeletion"');
    expect(html).toContain('name="confirmDeleteManagedDriveFiles"');
    expect(html).toContain('data-slot="checkbox"');
    expect(html).toContain('role="checkbox"');
    expect(html).toContain(
      "Also remove book copies that Lector saved to my Google Drive (other files in my Drive are never touched)",
    );
    // Both checkboxes unchecked by default
    expect(html).not.toMatch(/name="confirmAccountDeletion"[^>]*checked/);
    expect(html).not.toMatch(/name="confirmDeleteManagedDriveFiles"[^>]*checked/);

    expect(html).toContain("Disconnect Google Drive");
    expect(html).not.toContain("DRIVE_TIMEOUT");
    expect(html).toContain("Try again");
    expect(html).toContain("Remove saved books from this device");
    expect(html).toMatch(
      /<button[^>]*type="button"[^>]*>Remove saved books from this device<\/button>/,
    );
    expect(html).toContain("Backups expire in 30 days.");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("renders completed and in_progress states in DeleteAccountPanel", () => {
    const baseJob = FAILED_DELETION_STATUS.job;
    if (!baseJob) {
      throw new Error("Expected FAILED_DELETION_STATUS.job fixture");
    }
    const inProgressHtml = renderWithMenu(
      createElement(DeleteAccountPanel, {
        status: {
          ...FAILED_DELETION_STATUS,
          job: {
            ...baseJob,
            state: "in_progress",
            steps: [
              { name: "sessions", status: "completed", attempts: 1, completedAt: ISO_NOW },
              { name: "user_data", status: "pending", attempts: 0 },
            ],
          },
        },
        onStartDeletion: () => undefined,
      }),
    );
    expect(inProgressHtml).toContain("Deletion in progress");
    expect(inProgressHtml).toContain("Done");
    expect(inProgressHtml).toContain("Waiting");

    const completedHtml = renderWithMenu(
      createElement(DeleteAccountPanel, {
        status: {
          ...FAILED_DELETION_STATUS,
          job: {
            ...baseJob,
            state: "completed",
            steps: [{ name: "sessions", status: "completed", attempts: 1, completedAt: ISO_NOW }],
          },
        },
        onStartDeletion: () => undefined,
        onClearLocalData: () => undefined,
      }),
    );
    expect(completedHtml).toContain("Account deleted");
    expect(completedHtml).not.toContain('name="confirmAccountDeletion"');
    expect(completedHtml).toContain("Remove saved books from this device");
  });

  it("renders loading skeletons in SettingsView when loading without initial data", () => {
    const api = createSettingsApiClient({
      fetchFn: vi.fn(async () => jsonResponse({ data: PRIVACY, meta: { requestId: REQ_ID } })),
    });
    const html = renderWithMenu(
      createElement(SettingsView, {
        api,
        loading: true,
      }),
    );
    expect(html).toContain('data-slot="skeleton"');
    expect(html).not.toContain('name="personalizedHome"');
    expect(html).not.toContain("You haven&#x27;t downloaded a copy of your data yet.");
  });

  it("renders SettingsView wrapper with all three panels", () => {
    const api = createSettingsApiClient({
      fetchFn: vi.fn(async () => jsonResponse({ data: PRIVACY, meta: { requestId: REQ_ID } })),
    });
    const html = renderWithMenu(
      createElement(SettingsView, {
        api,
        initialPrivacy: PRIVACY,
        initialExportJobs: EXPORT_JOBS,
        initialDeletionStatus: FAILED_DELETION_STATUS,
        onClearLocalData: () => undefined,
      }),
    );

    expect(html).toContain("Save changes");
    expect(html).toContain("Download my data");
    expect(html).toContain("confirmDeleteManagedDriveFiles");
  });

  it("renders loadError alert banner and Retry button when settings refresh fails", () => {
    const api = createSettingsApiClient({
      fetchFn: vi.fn(async () => jsonResponse({ data: PRIVACY, meta: { requestId: REQ_ID } })),
    });
    const html = renderWithMenu(
      createElement(SettingsView, {
        api,
        initialPrivacy: PRIVACY,
        initialExportJobs: EXPORT_JOBS,
        loadError: "Service temporarily unavailable",
        onRetryLoad: () => undefined,
      }),
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain("Service temporarily unavailable");
    expect(html).toContain("Retry");
  });

  it("applies Neo-Swiss literary minimalism classes, headings, and zero external images", () => {
    const api = createSettingsApiClient({
      fetchFn: vi.fn(async () => jsonResponse({ data: PRIVACY, meta: { requestId: REQ_ID } })),
    });
    const html = renderWithMenu(
      createElement(SettingsView, {
        api,
        initialPrivacy: PRIVACY,
        initialExportJobs: EXPORT_JOBS,
        initialDeletionStatus: FAILED_DELETION_STATUS,
        onClearLocalData: () => undefined,
      }),
    );

    expect(html).toContain('id="settings-heading"');
    expect(html).toContain('id="privacy-panel-heading"');
    expect(html).toContain('id="export-panel-heading"');
    expect(html).toContain('id="delete-account-heading"');
    expect(html).toContain("max-w-[1200px]");
    expect(html).toContain("tabular-nums");
    expect(html).toContain("bg-[var(--surface-soft)]");
    expect(html).toContain("bg-[var(--destructive-soft)]");
    expect(html).toContain('data-slot="separator"');
    expect(html).not.toContain("<img");
    expect(html).toContain('data-slot="switch"');
  });

  it("renders OfflineRetentionPanel using Radix RadioGroup", () => {
    const html = renderWithMenu(
      createElement(OfflineRetentionPanel, {
        retentionDays: 7,
        onSave: () => undefined,
      }),
    );
    expect(html).toContain('data-slot="radio-group"');
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('role="radio"');
    expect(html).toContain("7 days");
    expect(html).not.toMatch(/<input(?![^>]*aria-hidden="true")[^>]*type="radio"/);
  });

  it("renders Drive auto-upload toggle checked by default and reflects false/error/hint states", () => {
    const api = createSettingsApiClient({
      fetchFn: vi.fn(async () => jsonResponse({ data: PRIVACY, meta: { requestId: REQ_ID } })),
    });

    const defaultHtml = renderWithMenu(
      createElement(SettingsView, {
        api,
        initialPrivacy: PRIVACY,
        driveConnected: true,
        onDriveAutoUploadChange: () => undefined,
      }),
    );
    expect(defaultHtml).toContain("Auto-upload imported books to Google Drive");
    expect(defaultHtml).toContain('aria-checked="true"');
    expect(defaultHtml).toContain("Applies when Google Drive is connected");

    const optedOutHtml = renderWithMenu(
      createElement(SettingsView, {
        api,
        initialPrivacy: PRIVACY,
        driveAutoUpload: false,
        driveConnected: false,
        driveAutoUploadError: "Could not update Drive auto-upload setting.",
        onDriveAutoUploadChange: () => undefined,
      }),
    );
    expect(optedOutHtml).toContain('name="driveAutoUpload"');
    expect(optedOutHtml).toContain('aria-checked="false"');
    expect(optedOutHtml).toContain("Could not update Drive auto-upload setting.");
  });
});
