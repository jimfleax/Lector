import { describe, expect, it } from "vitest";
import {
  DRIVE_BOOKS_FOLDER_NAME,
  DRIVE_CONNECTION_STATUSES,
  DRIVE_FILE_SCOPE,
  DRIVE_MAX_BINARY_BYTES,
  DRIVE_PROVIDER_GOOGLE,
  DRIVE_REQUIRED_SCOPES,
  DRIVE_ROOT_FOLDER_NAME,
  canDeleteDriveFile,
  hasRequiredDriveScope,
  isDriveActionAllowed,
  isDriveConnectionStatus,
  isLectorManagedDriveFile,
  mapDriveMimeOrExtToAlphaFormat,
  validateDriveScopeOnlyDriveFile,
  type BookRecord,
  type DownloadTicketClaims,
  type DriveCredentialRecord,
  type DriveFolderInfo,
  type EncryptedTokenEnvelope,
} from "./index.js";

describe("drive domain constants and types", () => {
  it("exports expected Drive constants", () => {
    expect(DRIVE_PROVIDER_GOOGLE).toBe("google_drive");
    expect(DRIVE_FILE_SCOPE).toBe("https://www.googleapis.com/auth/drive.file");
    expect(DRIVE_REQUIRED_SCOPES).toEqual([DRIVE_FILE_SCOPE]);
    expect(DRIVE_MAX_BINARY_BYTES).toBe(50 * 1024 * 1024);
    expect(DRIVE_ROOT_FOLDER_NAME).toBe("Lector");
    expect(DRIVE_BOOKS_FOLDER_NAME).toBe("Books");
    expect(DRIVE_CONNECTION_STATUSES).toEqual([
      "connected",
      "revocation_pending",
      "disconnected",
      "error",
    ]);
  });

  it("supports EncryptedTokenEnvelope, DriveCredentialRecord, DriveFolderInfo, and DownloadTicketClaims", () => {
    const now = new Date("2026-12-27T12:00:00.000Z");
    const envelope: EncryptedTokenEnvelope = {
      alg: "aes-256-gcm",
      keyVersion: 1,
      iv: "AAAAAAAAAAAAAAAA",
      authTag: "BBBBBBBBBBBBBBBBBBBBBA==",
      ciphertext: "Y2lwaGVydGV4dA==",
    };
    const cred: DriveCredentialRecord = {
      userId: "550e8400-e293-41d4-a716-446655440000",
      provider: DRIVE_PROVIDER_GOOGLE,
      encryptedRefreshToken: envelope,
      grantedScopes: [DRIVE_FILE_SCOPE],
      status: "connected",
      lectorFolderId: "folder-root",
      lectorBooksFolderId: "folder-books",
      connectedAt: now,
      updatedAt: now,
      lastUsedAt: now,
      revocationAttempts: 0,
      schemaVersion: 1,
    };
    const folder: DriveFolderInfo = {
      rootFolderId: "folder-root",
      booksFolderId: "folder-books",
      created: true,
    };
    const claims: DownloadTicketClaims = {
      userId: cred.userId,
      bookId: "660e8400-e293-41d4-a716-446655440001",
      driveFileId: "drive-file-123",
      exp: Math.floor(now.getTime() / 1000) + 120,
    };

    expect(cred.encryptedRefreshToken?.keyVersion).toBe(1);
    expect(folder.created).toBe(true);
    expect(claims.driveFileId).toBe("drive-file-123");
  });
});

describe("drive connection guards", () => {
  it("validates DriveConnectionStatus values", () => {
    expect(isDriveConnectionStatus("connected")).toBe(true);
    expect(isDriveConnectionStatus("revocation_pending")).toBe(true);
    expect(isDriveConnectionStatus("disconnected")).toBe(true);
    expect(isDriveConnectionStatus("error")).toBe(true);
    expect(isDriveConnectionStatus("pending")).toBe(false);
    expect(isDriveConnectionStatus("")).toBe(false);
  });

  it("allows Drive actions only when connected", () => {
    expect(isDriveActionAllowed("connected")).toBe(true);
    expect(isDriveActionAllowed("revocation_pending")).toBe(false);
    expect(isDriveActionAllowed("disconnected")).toBe(false);
    expect(isDriveActionAllowed("error")).toBe(false);
  });
});

describe("drive scope validation", () => {
  it("accepts drive.file scope alone", () => {
    expect(hasRequiredDriveScope([DRIVE_FILE_SCOPE])).toBe(true);
    expect(validateDriveScopeOnlyDriveFile([DRIVE_FILE_SCOPE])).toEqual({
      ok: true,
      value: [DRIVE_FILE_SCOPE],
    });
  });

  it("accepts drive.file alongside non-Drive identity scopes", () => {
    const result = validateDriveScopeOnlyDriveFile(["openid", "email", DRIVE_FILE_SCOPE]);
    expect(result.ok).toBe(true);
  });

  it("rejects missing drive.file or empty scopes", () => {
    expect(hasRequiredDriveScope([])).toBe(false);
    expect(hasRequiredDriveScope(["openid", "email"])).toBe(false);
    expect(validateDriveScopeOnlyDriveFile([]).ok).toBe(false);
    expect(validateDriveScopeOnlyDriveFile(["openid", "email"]).ok).toBe(false);
  });

  it("rejects broad/full Drive scopes even when drive.file is also present", () => {
    const disallowed = [
      "https://www.googleapis.com/auth/drive",
      "https://www.googleapis.com/auth/drive.readonly",
      "https://www.googleapis.com/auth/drive.metadata",
      "https://www.googleapis.com/auth/drive.metadata.readonly",
      "https://www.googleapis.com/auth/drive.appdata",
      "https://www.googleapis.com/auth/drive.scripts",
      "https://www.googleapis.com/auth/drive.photos.readonly",
      "drive",
      "drive.readonly",
    ];

    for (const scope of disallowed) {
      expect(validateDriveScopeOnlyDriveFile([scope]).ok).toBe(false);
      expect(validateDriveScopeOnlyDriveFile([DRIVE_FILE_SCOPE, scope]).ok).toBe(false);
    }
  });
});

describe("drive managed file guards", () => {
  const now = new Date("2026-12-27T12:00:00.000Z");

  it("canDeleteDriveFile returns true only for Lector-managed Google Drive source with confirmed=true", () => {
    expect(canDeleteDriveFile({ kind: "google_drive", isLectorManaged: true }, true)).toBe(true);
    expect(canDeleteDriveFile({ kind: "google_drive", isLectorManaged: true }, false)).toBe(false);
    expect(canDeleteDriveFile({ kind: "google_drive", isLectorManaged: false }, true)).toBe(false);
    expect(canDeleteDriveFile({ kind: "google_drive" }, true)).toBe(false);
    expect(canDeleteDriveFile({ kind: "web_upload", isLectorManaged: true }, true)).toBe(false);
    expect(canDeleteDriveFile({ kind: "desktop_local", isLectorManaged: true }, true)).toBe(false);
    expect(canDeleteDriveFile(null, true)).toBe(false);
    expect(canDeleteDriveFile(undefined, true)).toBe(false);
  });

  it("isLectorManagedDriveFile checks matching driveFileId and isLectorManaged=true", () => {
    const book: Pick<BookRecord, "sources"> = {
      sources: [
        {
          kind: "google_drive",
          driveFileId: "managed-1",
          isLectorManaged: true,
          importedAt: now,
        },
        {
          kind: "google_drive",
          driveFileId: "picker-1",
          isLectorManaged: false,
          importedAt: now,
        },
        {
          kind: "web_upload",
          driveFileId: "web-1",
          isLectorManaged: true,
          importedAt: now,
        },
      ],
    };

    expect(isLectorManagedDriveFile(book, "managed-1")).toBe(true);
    expect(isLectorManagedDriveFile(book, "picker-1")).toBe(false);
    expect(isLectorManagedDriveFile(book, "web-1")).toBe(false);
    expect(isLectorManagedDriveFile(book, "missing")).toBe(false);
  });
});

describe("mapDriveMimeOrExtToAlphaFormat", () => {
  it("maps Alpha MIME types and extensions", () => {
    expect(mapDriveMimeOrExtToAlphaFormat("application/epub+zip")).toBe("epub");
    expect(mapDriveMimeOrExtToAlphaFormat("application/pdf")).toBe("pdf");
    expect(mapDriveMimeOrExtToAlphaFormat("text/plain; charset=utf-8")).toBe("txt");
    expect(mapDriveMimeOrExtToAlphaFormat("text/html")).toBe("html");
    expect(mapDriveMimeOrExtToAlphaFormat("application/xhtml+xml")).toBe("html");

    expect(mapDriveMimeOrExtToAlphaFormat(undefined, "book.EPUB")).toBe("epub");
    expect(mapDriveMimeOrExtToAlphaFormat("application/octet-stream", "paper.pdf")).toBe("pdf");
    expect(mapDriveMimeOrExtToAlphaFormat(undefined, "notes.txt")).toBe("txt");
    expect(mapDriveMimeOrExtToAlphaFormat(undefined, "chapter.htm")).toBe("html");
    expect(mapDriveMimeOrExtToAlphaFormat(undefined, "chapter.html")).toBe("html");
  });

  it("rejects non-Alpha formats and executables", () => {
    expect(mapDriveMimeOrExtToAlphaFormat(undefined, "book.docx")).toBeNull();
    expect(mapDriveMimeOrExtToAlphaFormat(undefined, "book.mobi")).toBeNull();
    expect(mapDriveMimeOrExtToAlphaFormat(undefined, "comic.cbz")).toBeNull();
    expect(mapDriveMimeOrExtToAlphaFormat(undefined, "malware.exe")).toBeNull();
    expect(
      mapDriveMimeOrExtToAlphaFormat(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "book.docx",
      ),
    ).toBeNull();
    expect(mapDriveMimeOrExtToAlphaFormat(undefined, "noext")).toBeNull();
    expect(mapDriveMimeOrExtToAlphaFormat(undefined, undefined)).toBeNull();
  });
});
