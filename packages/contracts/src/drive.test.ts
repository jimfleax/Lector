import { describe, expect, it } from "vitest";
import {
  DRIVE_FILE_SCOPE,
  DRIVE_MAX_BINARY_BYTES,
  DriveConnectRequestSchema,
  DriveConnectResponseDataSchema,
  DriveConnectionStatusSchema,
  DriveDeleteFileRequestSchema,
  DriveDeleteFileResponseDataSchema,
  DriveDisconnectResponseDataSchema,
  DriveDownloadTicketResponseDataSchema,
  DriveFolderEnsureDataSchema,
  DriveImportRequestSchema,
  DriveStatusDataSchema,
  DriveUploadResponseDataSchema,
  ErrorCodeSchema,
} from "./index.js";

const VALID_UUID = "550e8400-e293-41d4-a716-446655440000";
const VALID_BOOK_UUID = "660e8400-e293-41d4-a716-446655440001";
const VALID_TS = "2026-12-27T12:00:00.000Z";

function makeValidStatus(overrides: Record<string, unknown> = {}) {
  return {
    status: "connected",
    provider: "google_drive",
    scopes: [DRIVE_FILE_SCOPE],
    hasRequiredScope: true,
    folderId: "root-1",
    booksFolderId: "books-1",
    connectedAt: VALID_TS,
    lastUsedAt: VALID_TS,
    revocationPending: false,
    revocationAttempts: 0,
    ...overrides,
  };
}

describe("Drive error codes", () => {
  it("accepts additive Drive error codes in ErrorCodeSchema", () => {
    expect(ErrorCodeSchema.safeParse("DRIVE_NOT_CONNECTED").success).toBe(true);
    expect(ErrorCodeSchema.safeParse("DRIVE_SCOPE_DENIED").success).toBe(true);
    expect(ErrorCodeSchema.safeParse("DRIVE_REVOCATION_PENDING").success).toBe(true);
    expect(ErrorCodeSchema.safeParse("FORBIDDEN_MANAGED_ONLY").success).toBe(true);
    expect(ErrorCodeSchema.safeParse("DRIVE_UPSTREAM_ERROR").success).toBe(true);
    expect(ErrorCodeSchema.safeParse("PAYLOAD_TOO_LARGE").success).toBe(true);
  });
});

describe("DriveConnectionStatusSchema", () => {
  it("accepts documented statuses and rejects unknown values", () => {
    for (const status of ["connected", "revocation_pending", "disconnected", "error"]) {
      expect(DriveConnectionStatusSchema.safeParse(status).success).toBe(true);
    }
    expect(DriveConnectionStatusSchema.safeParse("active").success).toBe(false);
  });
});

describe("DriveStatusDataSchema", () => {
  it("accepts valid non-secret status DTO", () => {
    expect(DriveStatusDataSchema.safeParse(makeValidStatus()).success).toBe(true);
  });

  it("rejects any token or encryption secret fields (strict)", () => {
    const forbiddenFields = [
      { refreshToken: "rt-123" },
      { accessToken: "at-123" },
      { encryptedRefreshToken: { keyVersion: 1, iv: "a", authTag: "b", ciphertext: "c" } },
      { ciphertext: "secret" },
      { authTag: "tag" },
      { iv: "iv" },
      { keyVersion: 1 },
      { ownerId: VALID_UUID },
    ];
    for (const extra of forbiddenFields) {
      expect(DriveStatusDataSchema.safeParse(makeValidStatus(extra)).success).toBe(false);
    }
  });
});

describe("DriveConnectRequestSchema and DriveConnectResponseDataSchema", () => {
  it("accepts valid begin mode with safe relative returnPath", () => {
    expect(
      DriveConnectRequestSchema.safeParse({ mode: "begin", returnPath: "/library" }).success,
    ).toBe(true);
    expect(DriveConnectRequestSchema.safeParse({ mode: "begin" }).success).toBe(true);
  });

  it("rejects open-redirect returnPath values", () => {
    for (const bad of [
      "//evil.example",
      "https://evil.example/cb",
      "javascript:alert(1)",
      "/foo\\bar",
      "relative/path",
    ]) {
      expect(DriveConnectRequestSchema.safeParse({ mode: "begin", returnPath: bad }).success).toBe(
        false,
      );
    }
  });

  it("accepts valid complete mode and rejects unknown fields", () => {
    expect(
      DriveConnectRequestSchema.safeParse({
        mode: "complete",
        code: "auth-code-123",
        state: "signed-state-456",
      }).success,
    ).toBe(true);
    expect(
      DriveConnectRequestSchema.safeParse({
        mode: "complete",
        code: "auth-code-123",
        state: "signed-state-456",
        refreshToken: "nope",
      }).success,
    ).toBe(false);
  });

  it("validates begin and complete connect responses", () => {
    expect(
      DriveConnectResponseDataSchema.safeParse({
        mode: "begin",
        authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?client_id=abc",
        state: "signed-state-456",
        scopes: [DRIVE_FILE_SCOPE],
      }).success,
    ).toBe(true);

    expect(
      DriveConnectResponseDataSchema.safeParse({
        mode: "begin",
        authorizationUrl: "http://insecure.example/auth",
        state: "signed-state-456",
        scopes: [DRIVE_FILE_SCOPE],
      }).success,
    ).toBe(false);

    expect(
      DriveConnectResponseDataSchema.safeParse({
        mode: "complete",
        connection: makeValidStatus(),
      }).success,
    ).toBe(true);
  });
});

describe("DriveFolderEnsureDataSchema", () => {
  it("accepts valid folder info and rejects unknown fields", () => {
    expect(
      DriveFolderEnsureDataSchema.safeParse({
        rootFolderId: "root-1",
        booksFolderId: "books-1",
        created: true,
      }).success,
    ).toBe(true);
    expect(
      DriveFolderEnsureDataSchema.safeParse({
        rootFolderId: "root-1",
        booksFolderId: "books-1",
        created: true,
        extra: "nope",
      }).success,
    ).toBe(false);
  });
});

describe("DriveImportRequestSchema", () => {
  it("accepts supported formats within 50 MiB", () => {
    expect(
      DriveImportRequestSchema.safeParse({
        driveFileId: "drive-123",
        fileName: "dune.epub",
        mimeType: "application/epub+zip",
        sizeBytes: DRIVE_MAX_BINARY_BYTES,
      }).success,
    ).toBe(true);
    expect(
      DriveImportRequestSchema.safeParse({
        driveFileId: "drive-456",
        fileName: "paper.pdf",
        format: "pdf",
      }).success,
    ).toBe(true);
    expect(
      DriveImportRequestSchema.safeParse({
        driveFileId: "drive-789",
        fileName: "notes.txt",
      }).success,
    ).toBe(true);
    expect(
      DriveImportRequestSchema.safeParse({
        driveFileId: "drive-012",
        fileName: "chapter.html",
      }).success,
    ).toBe(true);
  });

  it("rejects unsupported formats and oversized files", () => {
    expect(
      DriveImportRequestSchema.safeParse({
        driveFileId: "drive-bad-1",
        fileName: "book.docx",
      }).success,
    ).toBe(false);
    expect(
      DriveImportRequestSchema.safeParse({
        driveFileId: "drive-bad-2",
        fileName: "comic.cbz",
      }).success,
    ).toBe(false);
    expect(
      DriveImportRequestSchema.safeParse({
        driveFileId: "drive-bad-3",
        fileName: "book.mobi",
        format: "mobi",
      }).success,
    ).toBe(false);
    expect(
      DriveImportRequestSchema.safeParse({
        driveFileId: "drive-big",
        fileName: "huge.epub",
        sizeBytes: DRIVE_MAX_BINARY_BYTES + 1,
      }).success,
    ).toBe(false);
  });
});

describe("DriveDownloadTicketResponseDataSchema", () => {
  it("accepts valid ticket response and rejects Google tokens", () => {
    const valid = {
      ticket: "hmac.ticket.payload",
      downloadPath: "/api/v1/integrations/google-drive/downloads/hmac.ticket.payload",
      expiresAt: VALID_TS,
      bookId: VALID_BOOK_UUID,
      driveFileId: "drive-123",
      expectedSizeBytes: 1024,
      contentType: "application/epub+zip",
    };
    expect(DriveDownloadTicketResponseDataSchema.safeParse(valid).success).toBe(true);
    expect(
      DriveDownloadTicketResponseDataSchema.safeParse({
        ...valid,
        accessToken: "ya29.secret",
      }).success,
    ).toBe(false);
    expect(
      DriveDownloadTicketResponseDataSchema.safeParse({
        ...valid,
        downloadPath: "https://www.googleapis.com/drive/v3/files/123?alt=media",
      }).success,
    ).toBe(false);
  });
});

describe("DriveUploadResponseDataSchema", () => {
  it("requires isLectorManaged literal true", () => {
    const valid = {
      book: {
        publicId: VALID_BOOK_UUID,
        title: "Dune",
        authors: ["Frank Herbert"],
        format: "epub",
        sources: [
          {
            kind: "google_drive",
            driveFileId: "drive-123",
            isLectorManaged: true,
            importedAt: VALID_TS,
          },
        ],
        status: "want_to_read",
        createdAt: VALID_TS,
        updatedAt: VALID_TS,
      },
      driveFileId: "drive-123",
      isLectorManaged: true,
      folderId: "books-1",
    };
    expect(DriveUploadResponseDataSchema.safeParse(valid).success).toBe(true);
    expect(
      DriveUploadResponseDataSchema.safeParse({ ...valid, isLectorManaged: false }).success,
    ).toBe(false);
  });
});

describe("DriveDisconnectResponseDataSchema", () => {
  it("accepts disconnected and revocation_pending outcomes", () => {
    expect(
      DriveDisconnectResponseDataSchema.safeParse({
        status: "disconnected",
        remoteRevoked: true,
        credentialsDeleted: true,
        revocationPending: false,
      }).success,
    ).toBe(true);
    expect(
      DriveDisconnectResponseDataSchema.safeParse({
        status: "revocation_pending",
        remoteRevoked: false,
        credentialsDeleted: false,
        revocationPending: true,
      }).success,
    ).toBe(true);
  });
});

describe("DriveDeleteFileRequestSchema and DriveDeleteFileResponseDataSchema", () => {
  it("requires confirmed: true literal for destructive managed file delete", () => {
    expect(DriveDeleteFileRequestSchema.safeParse({ confirmed: true }).success).toBe(true);
    expect(DriveDeleteFileRequestSchema.safeParse({ confirmed: false }).success).toBe(false);
    expect(DriveDeleteFileRequestSchema.safeParse({}).success).toBe(false);
    expect(
      DriveDeleteFileResponseDataSchema.safeParse({
        driveFileId: "drive-123",
        deleted: true,
        isLectorManaged: true,
      }).success,
    ).toBe(true);
    expect(
      DriveDeleteFileResponseDataSchema.safeParse({
        driveFileId: "drive-123",
        deleted: true,
        isLectorManaged: false,
      }).success,
    ).toBe(false);
  });
});
