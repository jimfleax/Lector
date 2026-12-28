import type { BookRecord, DriveUploadResponseData } from "@lector/contracts";
import { describe, expect, it, vi } from "vitest";
import { DriveApiError } from "../drive/api.js";
import { createSessionFileStore } from "./session-file-store.js";
import { hasGoogleDriveSource, toSafeUploadErrorMessage } from "./useBookTransfers.js";

function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
  const now = "2026-12-28T00:00:00.000Z";
  return {
    publicId: "book-1",
    title: "Test Book",
    authors: [],
    format: "epub",
    sources: [{ kind: "web_upload", importedAt: now }],
    status: "want_to_read",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("useBookTransfers helpers", () => {
  it("detects google_drive source accurately", () => {
    expect(hasGoogleDriveSource(makeBook())).toBe(false);
    expect(
      hasGoogleDriveSource(
        makeBook({
          sources: [
            {
              kind: "google_drive",
              driveFileId: "drive-123",
              isLectorManaged: true,
              importedAt: "2026-12-28T00:00:00.000Z",
            },
          ],
        }),
      ),
    ).toBe(true);
  });

  it("maps HTTP 413 to a friendly device-saved upload error message", () => {
    const err = new DriveApiError(413, "PAYLOAD_TOO_LARGE", "Too large");
    expect(toSafeUploadErrorMessage(err)).toContain("saved on this device");
  });

  it("keeps existing session file store behavior intact", () => {
    const store = createSessionFileStore();
    const file = new File(["hello"], "hello.txt", { type: "text/plain" });
    store.set("b1", file);
    expect(store.has("b1")).toBe(true);
    expect(store.get("b1")).toBe(file);
  });

  it("verifies catalog import saves under book.publicId instead of operationId", async () => {
    const { runCatalogImportPipeline } = await import("../catalog/useCatalog.js");
    const saveFile = vi.fn<(publicId: string, file: File) => Promise<unknown>>(async () => ({}));
    const book = makeBook({ publicId: "canonical-book-id" });
    const bytes = new TextEncoder().encode("hello world");

    const result = await runCatalogImportPipeline({
      book: {
        catalogId: "gutenberg:1",
        source: "gutenberg",
        externalId: "1",
        title: "Sample",
        authors: ["Author"],
        languages: ["en"],
        subjects: [],
        licenseStatus: "public_domain",
        attributionUrl: "https://www.gutenberg.org/ebooks/1",
        assets: [
          {
            assetId: "a1",
            format: "txt",
            mimeType: "text/plain",
            deliveryMode: "stream",
            directCorsAllowed: false,
            requiresGeneration: false,
            licenseLabel: "Public Domain",
            verifiedAt: "2026-12-28T00:00:00.000Z",
          },
        ],
        alreadyInLibrary: false,
      },
      operationId: "client-op-id",
      fileStore: { saveFile },
      validateFn: async () => ({
        format: "txt",
        fileName: "sample.txt",
        byteLength: bytes.byteLength,
        contentFingerprint: "a".repeat(64),
      }),
      apiClient: {
        getSuggestions: vi.fn(),
        searchCatalog: vi.fn(),
        getCatalogDownloadManifest: vi.fn(),
        downloadCatalogItemStream: vi.fn(async () => ({
          bytes,
          filename: "sample.txt",
          contentType: "text/plain",
          sha256: "a".repeat(64),
          byteSize: bytes.byteLength,
          licenseLabel: "Public Domain",
        })),
        importCatalogBook: vi.fn(async () => ({
          book,
          alreadyImported: false,
          replayed: false,
        })),
      },
    });

    expect(saveFile).toHaveBeenCalledTimes(1);
    expect(saveFile.mock.calls[0]?.[0]).toBe("canonical-book-id");
    expect(result.savedFile?.name).toBe("sample.txt");

    const dummyUpload: DriveUploadResponseData = {
      book,
      driveFileId: "df1",
      isLectorManaged: true,
      folderId: "f1",
    };
    expect(dummyUpload.isLectorManaged).toBe(true);
  });
});
