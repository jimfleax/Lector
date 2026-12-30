import { DRIVE_FILE_SCOPE, DRIVE_PROVIDER, type DriveStatusData } from "@lector/contracts";
import {
  createInMemoryOpfsBackend,
  type BinaryMetaRecord,
  type BinaryMetaStorePort,
} from "@lector/platform-web";
import { describe, expect, it, vi } from "vitest";
import { CSRF_COOKIE_SECURE, CSRF_HEADER_NAME } from "../auth/api-client.js";
import { createPersistentFileStore } from "../library/persistent-file-store.js";
import { DriveApiError, createDriveApiClient } from "./api.js";
import { DriveDownloadError, downloadDriveBook } from "./drive-downloader.js";
import { DrivePickerError, createDrivePickerLoader } from "./picker-loader.js";
import { formatDriveStatusMessage, toSafeDriveErrorMessage } from "./useDrive.js";

const BOOK_ID = "11111111-1111-4111-8111-111111111111";
const NOW = "2026-12-27T19:00:00.000Z";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function bytesResponse(
  chunks: readonly Uint8Array[],
  headers: Record<string, string> = {},
  status = 200,
): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
  return new Response(stream, { status, headers });
}

function createMemoryMetaStore(): BinaryMetaStorePort {
  const map = new Map<string, BinaryMetaRecord>();
  return {
    async getBinaryMeta(publicId) {
      return map.get(publicId) ?? null;
    },
    async putBinaryMeta(record) {
      map.set(record.publicId, record);
    },
    async listBinaryMeta() {
      return Array.from(map.values());
    },
    async deleteBinaryMeta(publicId) {
      map.delete(publicId);
    },
  };
}

function makeBookRecord(overrides: Record<string, unknown> = {}) {
  return {
    publicId: BOOK_ID,
    title: "Test Book",
    authors: ["Author"],
    format: "txt",
    sources: [
      {
        kind: "google_drive",
        driveFileId: "drive-file-1",
        isLectorManaged: false,
        importedAt: NOW,
      },
    ],
    status: "want_to_read",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeStatus(overrides: Partial<DriveStatusData> = {}): DriveStatusData {
  return {
    status: "connected",
    provider: DRIVE_PROVIDER,
    scopes: [DRIVE_FILE_SCOPE],
    hasRequiredScope: true,
    revocationPending: false,
    revocationAttempts: 0,
    ...overrides,
  };
}

describe("createDriveApiClient", () => {
  it("sends __Host-lector_csrf cookie value as X-CSRF-Token on mutations with credentials include", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchFn: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init: init ?? {} });
      return jsonResponse({
        data: {
          mode: "begin",
          authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?scope=drive.file",
          state: "signed-state",
          scopes: [DRIVE_FILE_SCOPE],
        },
      });
    };

    const client = createDriveApiClient({
      baseUrl: "/api/v1",
      fetchFn,
      getCookie: (name) => (name === CSRF_COOKIE_SECURE ? "csrf-secure-token" : undefined),
    });

    const result = await client.beginConnect({ returnPath: "/library" });
    expect(result.mode).toBe("begin");
    expect(calls).toHaveLength(1);
    const headers = new Headers(calls[0]?.init.headers);
    expect(headers.get(CSRF_HEADER_NAME)).toBe("csrf-secure-token");
    expect(calls[0]?.init.credentials).toBe("include");
    expect(calls[0]?.init.method).toBe("POST");
  });

  it("rejects status payloads that leak refresh or access tokens", async () => {
    const fetchFn: typeof fetch = async () =>
      jsonResponse({
        data: {
          ...makeStatus(),
          refreshToken: "leaked-refresh",
        },
      });

    const client = createDriveApiClient({ baseUrl: "/api/v1", fetchFn });
    await expect(client.getStatus()).rejects.toThrow();
  });

  it("surfaces revocation_pending cleanly on disconnect", async () => {
    const fetchFn: typeof fetch = async () =>
      jsonResponse({
        data: {
          status: "revocation_pending",
          remoteRevoked: false,
          credentialsDeleted: false,
          revocationPending: true,
        },
      });

    const client = createDriveApiClient({
      baseUrl: "/api/v1",
      fetchFn,
      getCookie: () => "tok",
    });

    const res = await client.disconnect();
    expect(res.status).toBe("revocation_pending");
    expect(res.revocationPending).toBe(true);
    expect(
      formatDriveStatusMessage(
        makeStatus({ status: "revocation_pending", revocationPending: true }),
      ),
    ).toMatch(/removing access/i);
  });

  it("requires explicit confirmed: true before calling deleteManagedFile", async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const client = createDriveApiClient({
      baseUrl: "/api/v1",
      fetchFn: fetchSpy,
      getCookie: () => "tok",
    });

    await expect(
      client.deleteManagedFile("drive-file-1", { confirmed: false } as unknown as {
        confirmed: true;
      }),
    ).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        data: {
          driveFileId: "drive-file-1",
          deleted: true,
          isLectorManaged: true,
        },
      }),
    );

    const deleted = await client.deleteManagedFile("drive-file-1", { confirmed: true });
    expect(deleted.deleted).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const callInit = fetchSpy.mock.calls[0]?.[1];
    expect(new Headers(callInit?.headers).get(CSRF_HEADER_NAME)).toBe("tok");
  });

  it("imports a Picker-selected file and parses strict BookRecord", async () => {
    const fetchFn: typeof fetch = async () => jsonResponse({ data: makeBookRecord() });
    const client = createDriveApiClient({
      baseUrl: "/api/v1",
      fetchFn,
      getCookie: () => "tok",
    });

    const book = await client.importFile({
      driveFileId: "drive-file-1",
      fileName: "novel.txt",
      mimeType: "text/plain",
      sizeBytes: 128,
    });
    expect(book.publicId).toBe(BOOK_ID);
  });

  it("rejects unsafe downloadPath outside backend downloads route", async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const client = createDriveApiClient({ baseUrl: "/api/v1", fetchFn: fetchSpy });

    for (const invalid of [
      "",
      "   ",
      "https://evil.example/file",
      "//evil.example/file",
      "/api/v1/integrations/google-drive/downloads\\tkt",
      "/api/v1/other/path",
    ]) {
      await expect(client.downloadByTicket(invalid)).rejects.toMatchObject({
        name: "DriveApiError",
        status: 400,
        code: "VALIDATION_ERROR",
      });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("keeps relative ticket downloadPath unchanged when baseUrl is relative", async () => {
    const fetchSpy = vi.fn<typeof fetch>(async () => bytesResponse([new Uint8Array([1, 2, 3])]));
    const client = createDriveApiClient({ baseUrl: "/api/v1", fetchFn: fetchSpy });

    await client.downloadByTicket("/api/v1/integrations/google-drive/downloads/tkt-rel");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]?.[0]).toBe("/api/v1/integrations/google-drive/downloads/tkt-rel");
  });

  it("resolves ticket downloadPath against absolute http and https API origins", async () => {
    const httpFetch = vi.fn<typeof fetch>(async () => bytesResponse([new Uint8Array([1])]));
    const httpClient = createDriveApiClient({
      baseUrl: "http://localhost:3001/api/v1",
      fetchFn: httpFetch,
    });
    await httpClient.downloadByTicket("/api/v1/integrations/google-drive/downloads/tkt-http");
    expect(httpFetch).toHaveBeenCalledTimes(1);
    expect(httpFetch.mock.calls[0]?.[0]).toBe(
      "http://localhost:3001/api/v1/integrations/google-drive/downloads/tkt-http",
    );

    const httpsFetch = vi.fn<typeof fetch>(async () => bytesResponse([new Uint8Array([2])]));
    const httpsClient = createDriveApiClient({
      baseUrl: "https://api.lector.example/api/v1",
      fetchFn: httpsFetch,
    });
    await httpsClient.downloadByTicket("/api/v1/integrations/google-drive/downloads/tkt-https");
    expect(httpsFetch).toHaveBeenCalledTimes(1);
    expect(httpsFetch.mock.calls[0]?.[0]).toBe(
      "https://api.lector.example/api/v1/integrations/google-drive/downloads/tkt-https",
    );
  });

  it("maps API errors to safe user-facing messages", () => {
    const err = new DriveApiError(403, "CSRF_REJECTED", "csrf failed");
    expect(toSafeDriveErrorMessage(err)).toMatch(/security check/i);
  });
});

describe("createDrivePickerLoader", () => {
  it("makes zero script loads when googlePickerApiKey is unset", async () => {
    const loadScript = vi.fn<(url: string) => Promise<void>>(async () => {});
    const openPicker = vi.fn();

    const loader = createDrivePickerLoader({
      apiKey: undefined,
      loadScript,
      openPicker,
    });

    expect(loader.isConfigured()).toBe(false);
    await expect(loader.pickFile()).rejects.toThrow(DrivePickerError);
    expect(loadScript).not.toHaveBeenCalled();
    expect(openPicker).not.toHaveBeenCalled();
  });

  it("loads script lazily only after user calls pickFile and returns normalized metadata", async () => {
    const loadScript = vi.fn<(url: string) => Promise<void>>(async () => {});
    const openPicker = vi.fn(async () => ({
      status: "selected" as const,
      file: {
        driveFileId: "drv-123",
        name: "book.epub",
        mimeType: "application/epub+zip",
        sizeBytes: 4096,
      },
    }));

    const loader = createDrivePickerLoader({
      apiKey: "public-picker-key",
      loadScript,
      openPicker,
    });

    expect(loader.isConfigured()).toBe(true);
    expect(loadScript).not.toHaveBeenCalled();

    const first = await loader.pickFile();
    const second = await loader.pickFile();

    expect(loadScript).toHaveBeenCalledTimes(1);
    expect(first).toEqual({
      status: "selected",
      file: {
        driveFileId: "drv-123",
        name: "book.epub",
        mimeType: "application/epub+zip",
        sizeBytes: 4096,
      },
    });
    expect(second.status).toBe("selected");
  });
});

describe("downloadDriveBook", () => {
  it("downloads, validates, reports progress, and promotes atomically to OPFS", async () => {
    const content = new TextEncoder().encode("Hello Lector offline book content!");
    const opfsBackend = createInMemoryOpfsBackend();
    const metaStore = createMemoryMetaStore();
    const fileStore = createPersistentFileStore({ opfsBackend, metaStore, opfsAvailable: true });
    const progressEvents: number[] = [];

    const client = createDriveApiClient({
      baseUrl: "/api/v1",
      getCookie: () => "tok",
      fetchFn: async (input) => {
        const url = String(input);
        if (url.endsWith("/download-ticket")) {
          return jsonResponse({
            data: {
              ticket: "tkt-1",
              downloadPath: "/api/v1/integrations/google-drive/downloads/tkt-1",
              expiresAt: NOW,
              bookId: BOOK_ID,
              driveFileId: "drive-file-1",
              expectedSizeBytes: content.byteLength,
              contentType: "text/plain",
            },
          });
        }
        return bytesResponse([content.slice(0, 10), content.slice(10)], {
          "Content-Type": "text/plain",
          "Content-Length": String(content.byteLength),
        });
      },
    });

    const result = await downloadDriveBook({
      driveApi: client,
      fileStore,
      bookId: BOOK_ID,
      fileName: "hello.txt",
      onProgress: (p) => progressEvents.push(p.loadedBytes),
    });

    expect(result.byteLength).toBe(content.byteLength);
    expect(progressEvents[progressEvents.length - 1]).toBe(content.byteLength);
    const saved = await fileStore.getFileAsync(BOOK_ID);
    if (!saved) {
      throw new Error("Expected saved file");
    }
    expect(new TextDecoder().decode(await saved.arrayBuffer())).toBe(
      "Hello Lector offline book content!",
    );
    expect((await fileStore.getBinaryMeta(BOOK_ID))?.status).toBe("downloaded");
  });

  it("preserves previous valid copy when download is corrupt/truncated or cancelled", async () => {
    const validBytes = new TextEncoder().encode("Original valid book copy");
    const opfsBackend = createInMemoryOpfsBackend();
    const metaStore = createMemoryMetaStore();
    const fileStore = createPersistentFileStore({ opfsBackend, metaStore, opfsAvailable: true });

    await fileStore.saveFile(BOOK_ID, new File([validBytes], "book.txt", { type: "text/plain" }));

    // 1. Corrupt / truncated response (declared 50 bytes, delivered 5)
    const truncatedClient = createDriveApiClient({
      baseUrl: "/api/v1",
      getCookie: () => "tok",
      fetchFn: async (input) => {
        if (String(input).endsWith("/download-ticket")) {
          return jsonResponse({
            data: {
              ticket: "tkt-2",
              downloadPath: "/api/v1/integrations/google-drive/downloads/tkt-2",
              expiresAt: NOW,
              bookId: BOOK_ID,
              driveFileId: "drive-file-1",
              expectedSizeBytes: 50,
              contentType: "text/plain",
            },
          });
        }
        return bytesResponse([new Uint8Array([1, 2, 3, 4, 5])], {
          "Content-Type": "text/plain",
          "Content-Length": "50",
        });
      },
    });

    await expect(
      downloadDriveBook({
        driveApi: truncatedClient,
        fileStore,
        bookId: BOOK_ID,
        fileName: "book.txt",
      }),
    ).rejects.toThrow(DriveDownloadError);

    const afterTruncated = await fileStore.getFileAsync(BOOK_ID);
    if (!afterTruncated) {
      throw new Error("Expected file after truncated download");
    }
    expect(new TextDecoder().decode(await afterTruncated.arrayBuffer())).toBe(
      "Original valid book copy",
    );

    // 2. Cancelled via AbortSignal
    const controller = new AbortController();
    controller.abort(new Error("user cancelled"));
    await expect(
      downloadDriveBook({
        driveApi: truncatedClient,
        fileStore,
        bookId: BOOK_ID,
        fileName: "book.txt",
        signal: controller.signal,
      }),
    ).rejects.toThrow(DriveDownloadError);

    const afterCancel = await fileStore.getFileAsync(BOOK_ID);
    if (!afterCancel) {
      throw new Error("Expected file after cancelled download");
    }
    expect(new TextDecoder().decode(await afterCancel.arrayBuffer())).toBe(
      "Original valid book copy",
    );
    expect((await opfsBackend.listFiles("tmp")).length).toBe(0);
  });
});
