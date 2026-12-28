import type { BookRecord, DriveStatusData } from "@lector/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DriveConnectStep } from "./DriveConnectStep.js";
import { DrivePanel } from "./DrivePanel.js";
import { REVOCATION_PENDING_MESSAGE, type UseDriveState } from "./useDrive.js";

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
  it("renders optional connect and skip actions with drive.file scope disclosure", () => {
    const html = renderToStaticMarkup(
      createElement(DriveConnectStep, {
        onConnect: () => {},
        onSkip: () => {},
      }),
    );

    expect(html).toContain('aria-label="Connect Google Drive"');
    expect(html).toContain("drive.file");
    expect(html).toMatch(/never scans unrelated/i);
    expect(html).toContain("Connect Google Drive");
    expect(html).toContain("Skip for now");
  });

  it("disables actions when busy and shows optional error alert", () => {
    const html = renderToStaticMarkup(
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

    const html = renderToStaticMarkup(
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
    expect(html).toContain("revocation_pending");
    expect(html).toContain(REVOCATION_PENDING_MESSAGE);
    expect(html).toContain("Retry revocation");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Ensure Lector folder<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Open Google Picker<\/button>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Download to offline<\/button>/);
    expect(html).toMatch(/<input[^>]*type="file"[^>]*disabled=""/);
  });

  it("disables Google Picker with clear message when googlePickerApiKey is unset", () => {
    const drive = makeDriveState({
      status: makeStatus({ status: "connected" }),
      pickerConfigured: false,
    });

    const html = renderToStaticMarkup(
      createElement(DrivePanel, {
        drive,
        books: [],
      }),
    );

    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Open Google Picker<\/button>/);
    expect(html).toMatch(/Google Picker is disabled/i);
    expect(html).toMatch(/VITE_GOOGLE_PICKER_API_KEY|API key/i);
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

    const html = renderToStaticMarkup(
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
    const nonManagedHtml = renderToStaticMarkup(
      createElement(DrivePanel, {
        drive,
        books: [pickedBook],
      }),
    );
    expect(nonManagedHtml).toContain("Picked External Book");
    expect(nonManagedHtml).not.toContain("Delete Drive file");
    expect(nonManagedHtml).not.toContain("Confirm delete");

    // Managed book with confirmation pending: explicit checkbox required, confirm button disabled until checked
    const managedConfirmHtml = renderToStaticMarkup(
      createElement(DrivePanel, {
        drive,
        books: [managedBook],
        initialPendingDeleteFileId: "drive-managed-1",
      }),
    );
    expect(managedConfirmHtml).toContain("Managed Uploaded Book");
    expect(managedConfirmHtml).toContain('aria-label="Confirm deletion of Managed Uploaded Book"');
    expect(managedConfirmHtml).toContain('type="checkbox"');
    expect(managedConfirmHtml).toMatch(/<button[^>]*disabled=""[^>]*>Confirm delete<\/button>/);
    expect(managedConfirmHtml).toContain("Cancel");

    // Managed book without pending delete: shows Delete Drive file trigger button
    const managedDefaultHtml = renderToStaticMarkup(
      createElement(DrivePanel, {
        drive,
        books: [managedBook],
      }),
    );
    expect(managedDefaultHtml).toContain("Delete Drive file");
  });

  it("renders Upload local book to Drive control for local books", () => {
    const drive = makeDriveState({
      status: makeStatus({ status: "connected" }),
    });

    const html = renderToStaticMarkup(
      createElement(DrivePanel, {
        drive,
        books: [makeBook({ publicId: BOOK_LOCAL_ID, title: "Local EPUB" })],
      }),
    );

    expect(html).toContain("Local EPUB");
    expect(html).toContain("Upload local book to Drive");
    expect(html).toContain('type="file"');
  });

  it("handles disconnected and error states by disabling Drive actions", () => {
    for (const statusValue of ["disconnected", "error"] as const) {
      const drive = makeDriveState({
        status: makeStatus({ status: statusValue, hasRequiredScope: false, scopes: [] }),
      });

      const html = renderToStaticMarkup(
        createElement(DrivePanel, {
          drive,
          books: [],
        }),
      );

      expect(html).toContain(statusValue);
      expect(html).toContain("Connect Google Drive");
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Ensure Lector folder<\/button>/);
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Open Google Picker<\/button>/);
    }
  });
});
