import type { BookRecord, DriveStatusData } from "@lector/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../components/ui/tooltip.js";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { DriveConnectStep } from "./DriveConnectStep.js";
import { DriveOnboardingPage } from "./DriveOnboardingPage.js";
import { DrivePanel } from "./DrivePanel.js";
import { DriveApiError } from "./api.js";
import {
  DRIVE_UNAVAILABLE_MESSAGE,
  REVOCATION_PENDING_MESSAGE,
  type UseDriveState,
  toSafeDriveErrorMessage,
} from "./useDrive.js";

function render(node: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(
    createElement(TooltipProvider, null, createElement(ContextMenuProvider, null, node)),
  );
}

const BOOK_MANAGED_ID = "11111111-1111-4111-8111-111111111111";
const BOOK_PICKED_ID = "22222222-2222-4222-8222-222222222222";
const BOOK_LOCAL_ID = "33333333-3333-4333-8333-333333333333";
const ISO_NOW = "2026-12-27T10:00:00.000Z";

function makeStatus(overrides: Partial<DriveStatusData> = {}): DriveStatusData {
  return {
    provider: "google_drive",
    status: "connected",
    scopes: ["https://www.googleapis.com/auth/drive.file"],
    hasRequiredScope: true,
    folderId: "folder-root",
    booksFolderId: "folder-books",
    revocationPending: false,
    revocationAttempts: 0,
    ...overrides,
  };
}

function makeDriveState(overrides: Partial<UseDriveState> = {}): UseDriveState {
  return {
    status: makeStatus(),
    isLoading: false,
    isBusy: false,
    error: null,
    revocationPendingMessage: null,
    downloadProgress: null,
    pickerConfigured: true,
    refreshStatus: vi.fn(async () => null),
    beginConnect: vi.fn(async () => null),
    completeConnect: vi.fn(async () => null),
    ensureFolder: vi.fn(async () => null),
    importFile: vi.fn(async () => null),
    importFromPicker: vi.fn(async () => null),
    downloadBook: vi.fn(async () => null),
    cancelDownload: vi.fn(),
    uploadBook: vi.fn(async () => null),
    disconnect: vi.fn(async () => null),
    retryRevoke: vi.fn(async () => null),
    deleteManagedFile: vi.fn(async () => null),
    clearError: vi.fn(),
    ...overrides,
  };
}

function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
  return {
    publicId: BOOK_LOCAL_ID,
    title: "Local Book",
    authors: ["Author"],
    format: "epub",
    originalFileName: "local.epub",
    sources: [{ kind: "web_upload", importedAt: ISO_NOW }],
    status: "want_to_read",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    ...overrides,
  };
}

describe("DriveConnectStep", () => {
  it("renders optional connect and skip actions with plain-language access disclosure", () => {
    const html = render(
      createElement(DriveConnectStep, {
        onConnect: () => {},
        onSkip: () => {},
      }),
    );

    expect(html).toContain('aria-label="Connect Google Drive"');
    expect(html).not.toContain("drive.file");
    expect(html).toMatch(/never looks at or scans/i);
    expect(html).toContain("Connect Google Drive");
    expect(html).toContain("Skip for now");
  });

  it("disables actions when busy and shows optional error alert", () => {
    const html = render(
      createElement(DriveConnectStep, {
        busy: true,
        error: "Unable to connect right now.",
        onConnect: () => {},
        onSkip: () => {},
      }),
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain("Unable to connect right now.");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Connect Google Drive<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Skip for now<\/button>/);
  });
});

describe("DriveOnboardingPage", () => {
  it("renders plain-language reasons, avatar menu + sign-out icon, no greeting, no jargon, no images", () => {
    const html = render(
      createElement(DriveOnboardingPage, {
        user: {
          id: "user-1",
          email: "ada@example.com",
          displayName: "Ada Lovelace",
          status: "active",
          preferences: { theme: "system" },
          interests: [],
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
        onConnect: () => {},
        onContinueWithoutDrive: () => {},
        onSignOut: () => {},
        onOpenPrivacy: () => {},
      }),
    );

    expect(html).toContain("Connect your Google Drive");
    expect(html).not.toContain("Welcome,");
    expect(html).not.toContain("drive.file");
    expect(html).toContain('aria-label="Account menu"');
    expect(html).toContain("AL");
    expect(html).toContain('aria-label="Sign out"');
    expect(html).toContain("Your library stays yours");
    expect(html).toContain("Connect Google Drive");
    expect(html).toContain("Continue without Drive");
    expect(html).toContain("Privacy Policy");
    expect(html).not.toContain("<img");
    expect(html).not.toMatch(/non-commercial|india-first|18\+/i);
  });

  it("shows error alert and maps CONFIG_UNAVAILABLE / network errors calmly", () => {
    const message = toSafeDriveErrorMessage(
      new DriveApiError(503, "CONFIG_UNAVAILABLE", "Google Drive integration is not configured."),
    );
    expect(message).toBe(DRIVE_UNAVAILABLE_MESSAGE);
    expect(toSafeDriveErrorMessage(new TypeError("Failed to fetch"))).toMatch(
      /books on this device still work/i,
    );

    const html = render(
      createElement(DriveOnboardingPage, {
        error: "Something failed",
        onConnect: () => {},
        onContinueWithoutDrive: () => {},
        onSignOut: () => {},
      }),
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain("Something failed");

    const unavailableHtml = renderToStaticMarkup(
      createElement(DriveOnboardingPage, {
        unavailable: true,
        error: message,
        onConnect: () => {},
        onContinueWithoutDrive: () => {},
        onSignOut: () => {},
      }),
    );
    expect(unavailableHtml).toContain('role="status"');
    expect(unavailableHtml).not.toContain('role="alert"');
    expect(unavailableHtml).toMatch(/<button[^>]*disabled=""[^>]*>Connect Google Drive<\/button>/);
    expect(unavailableHtml).toContain("Continue with local library");
  });

  it("shows connecting loader label and disables actions while starting Drive OAuth", () => {
    const html = render(
      createElement(DriveOnboardingPage, {
        connecting: true,
        onConnect: () => {},
        onContinueWithoutDrive: () => {},
        onSignOut: () => {},
      }),
    );

    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Connecting to Google Drive…");
    expect(html).toContain("animate-spin");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Continue without Drive<\/button>/);
    expect(html).toMatch(/<button[^>]*aria-label="Sign out"[^>]*disabled=""/);
  });

  it("quietly disables Drive-only actions in DrivePanel when unavailable while keeping Open enabled", () => {
    const drive = makeDriveState({
      status: null,
      isConfigured: false,
      error: DRIVE_UNAVAILABLE_MESSAGE,
    });
    const html = render(
      createElement(DrivePanel, {
        drive,
        books: [makeBook({ title: "Local Classic" })],
        onOpenBook: () => {},
      }),
    );

    expect(html).toContain('role="status"');
    expect(html).not.toContain('role="alert"');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Connect Google Drive<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Set up Lector folder<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Choose from Google Drive<\/button>/);
    expect(html).toMatch(/<button(?![^>]*disabled="")[^>]*>Open<\/button>/);
    expect(html).toMatch(/<button(?![^>]*disabled="")[^>]*>Check connection<\/button>/);
  });
});

describe("DrivePanel", () => {
  it("disables Drive actions when revocation_pending and shows retry revocation", () => {
    const drive = makeDriveState({
      status: makeStatus({
        status: "revocation_pending",
        revocationPending: true,
        revocationAttempts: 2,
      }),
      revocationPendingMessage: REVOCATION_PENDING_MESSAGE,
    });

    const html = render(
      createElement(DrivePanel, {
        drive,
        books: [
          makeBook({
            publicId: BOOK_PICKED_ID,
            title: "Picked Book",
            sources: [
              {
                kind: "google_drive",
                driveFileId: "drive-picked-1",
                isLectorManaged: false,
                importedAt: ISO_NOW,
              },
            ],
          }),
        ],
      }),
    );

    expect(html).toContain('aria-label="Google Drive"');
    expect(html).toContain("Removing access");
    expect(html).toContain(REVOCATION_PENDING_MESSAGE.replaceAll("'", "&#x27;"));
    expect(html).toContain("Try removing access again");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Set up Lector folder<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Choose from Google Drive<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Download for offline<\/button>/);
    expect(html).toMatch(/<input[^>]*type="file"[^>]*disabled=""/);
  });

  it("disables Google Drive file chooser with plain message when picker key is unset", () => {
    const drive = makeDriveState({
      status: makeStatus({ status: "connected" }),
      pickerConfigured: false,
    });

    const html = render(
      createElement(DrivePanel, {
        drive,
        books: [],
      }),
    );

    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Choose from Google Drive<\/button>/);
    expect(html).toMatch(/Choosing files directly from Google Drive isn(&#x27;|')t available/i);
    expect(html).not.toContain("VITE_GOOGLE_PICKER_API_KEY");
  });

  it("shows download progress and cancel button while downloading", () => {
    const drive = makeDriveState({
      status: makeStatus({ status: "connected" }),
      isBusy: true,
      downloadProgress: {
        loadedBytes: 512,
        totalBytes: 1024,
        fraction: 0.5,
      },
    });

    const html = render(
      createElement(DrivePanel, {
        drive,
        books: [
          makeBook({
            publicId: BOOK_PICKED_ID,
            title: "Cloud Book",
            sources: [
              {
                kind: "google_drive",
                driveFileId: "drive-cloud-1",
                isLectorManaged: false,
                importedAt: ISO_NOW,
              },
            ],
          }),
        ],
      }),
    );

    expect(html).toContain('role="status"');
    expect(html).toContain("50%");
    expect(html).toContain("width:50%");
    expect(html).toContain("Cancel download");
    expect(html).toContain("512 B");
    expect(html).toContain("1.0 KB");
    expect(html).not.toContain("<img");
    expect(html).toContain("font-serif");
    expect(html).toContain("tabular-nums");
  });

  it("hides delete button for non-managed Drive files and requires explicit confirmation for managed files", () => {
    const drive = makeDriveState({
      status: makeStatus({ status: "connected" }),
    });

    const pickedBook = makeBook({
      publicId: BOOK_PICKED_ID,
      title: "Picked External Book",
      sources: [
        {
          kind: "google_drive",
          driveFileId: "drive-external-1",
          isLectorManaged: false,
          importedAt: ISO_NOW,
        },
      ],
    });
    const managedBook = makeBook({
      publicId: BOOK_MANAGED_ID,
      title: "Managed Uploaded Book",
      sources: [
        {
          kind: "google_drive",
          driveFileId: "drive-managed-1",
          isLectorManaged: true,
          importedAt: ISO_NOW,
        },
      ],
    });

    // Non-managed book only: NO delete button rendered
    const nonManagedHtml = render(
      createElement(DrivePanel, {
        drive,
        books: [pickedBook],
      }),
    );
    expect(nonManagedHtml).toContain("Picked External Book");
    expect(nonManagedHtml).toContain('aria-label="Linked from Google Drive"');
    expect(nonManagedHtml).not.toContain("Picked Drive file");
    expect(nonManagedHtml).not.toContain("Delete Drive file");
    expect(nonManagedHtml).not.toContain("Confirm delete");

    // Managed book with confirmation pending: explicit checkbox required, confirm button disabled until checked
    const managedConfirmHtml = render(
      createElement(DrivePanel, {
        drive,
        books: [managedBook],
        initialPendingDeleteFileId: "drive-managed-1",
      }),
    );
    expect(managedConfirmHtml).toContain("Managed Uploaded Book");
    expect(managedConfirmHtml).toContain('aria-label="Confirm deletion of Managed Uploaded Book"');
    expect(managedConfirmHtml).toContain('data-slot="checkbox"');
    expect(managedConfirmHtml).toContain('role="checkbox"');
    expect(managedConfirmHtml).toMatch(/<button[^>]*disabled=""[^>]*>Confirm delete<\/button>/);
    expect(managedConfirmHtml).toContain("Cancel");

    // Managed book without pending delete: shows Delete Drive file trigger button
    const managedDefaultHtml = render(
      createElement(DrivePanel, {
        drive,
        books: [managedBook],
      }),
    );
    expect(managedDefaultHtml).toContain("Delete Drive file");
    expect(managedDefaultHtml).toContain('aria-label="Saved in Google Drive by Lector"');
    expect(managedDefaultHtml).not.toContain("Lector-managed Drive file");
  });

  it("renders Upload local book to Drive control for local books", () => {
    const drive = makeDriveState({
      status: makeStatus({ status: "connected" }),
    });

    const html = render(
      createElement(DrivePanel, {
        drive,
        books: [makeBook({ publicId: BOOK_LOCAL_ID, title: "Local EPUB" })],
      }),
    );

    expect(html).toContain("Local EPUB");
    expect(html).not.toContain("Local book");
    expect(html).toContain("Upload local book to Drive");
    expect(html).toContain('type="file"');
  });

  it("handles disconnected and error states by disabling Drive actions", () => {
    for (const [statusValue, expectedLabel] of [
      ["disconnected", "Not connected"],
      ["error", "Needs attention"],
    ] as const) {
      const drive = makeDriveState({
        status: makeStatus({ status: statusValue, hasRequiredScope: false, scopes: [] }),
      });

      const html = render(
        createElement(DrivePanel, {
          drive,
          books: [],
        }),
      );

      expect(html).toContain(expectedLabel);
      expect(html).toContain("Connect Google Drive");
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Set up Lector folder<\/button>/);
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Choose from Google Drive<\/button>/);
    }
  });

  it("holds up Drive-requiring actions while driveLoading is true while keeping Open enabled", () => {
    const drive = makeDriveState({
      status: null,
      isLoading: true,
      error: null,
    });
    const html = render(
      createElement(DrivePanel, {
        drive,
        driveLoading: true,
        books: [makeBook({ title: "Local Classic" })],
        onOpenBook: () => {},
      }),
    );

    expect(html).toContain('role="status"');
    expect(html).toContain("Checking…");
    expect(html).toMatch(/Checking your Google Drive connection/i);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Set up Lector folder<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Choose from Google Drive<\/button>/);
    expect(html).toMatch(/<button(?![^>]*disabled="")[^>]*>Open<\/button>/);
    expect(html).toContain('aria-label="Open Local Classic"');
  });

  it("shows Retry connection button when Drive status fails to load", () => {
    const drive = makeDriveState({
      status: null,
      isLoading: false,
      isConfigured: true,
      error: "Unable to reach Google Drive right now. Local reading still works normally.",
    });
    const html = render(
      createElement(DrivePanel, {
        drive,
        books: [],
      }),
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain("Retry connection");
  });
});
