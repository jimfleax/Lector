import { describe, expect, it, vi } from "vitest";
import {
  GOOGLE_DRIVE_MAX_BINARY_BYTES,
  GOOGLE_DRIVE_SCOPE,
  GoogleDriveClientError,
  createGoogleDriveClient,
  escapeDriveQueryValue,
} from "./google-drive-client.js";

const FAKE_ACCESS_TOKEN = "ya29.super-secret-access-token-value";
const FAKE_REFRESH_TOKEN = "1//super-secret-refresh-token-value";

function createTestClient(fetchImpl: typeof fetch) {
  return createGoogleDriveClient({
    clientId: "client-id.apps.googleusercontent.com",
    clientSecret: "client-secret-value",
    redirectUri: "https://api.lector.example/api/v1/integrations/google-drive/callback",
    fetchImpl,
  });
}

describe("escapeDriveQueryValue", () => {
  it("escapes backslashes and single quotes for Drive query syntax", () => {
    expect(escapeDriveQueryValue("Lector's \\Books")).toBe("Lector\\'s \\\\Books");
  });
});

describe("createGoogleDriveClient", () => {
  it("builds OAuth URL restricted to drive.file scope only", () => {
    const client = createTestClient(vi.fn());
    const url = new URL(client.buildAuthUrl({ state: "signed-state-123" }));
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("scope")).toBe(GOOGLE_DRIVE_SCOPE);
    expect(url.searchParams.get("include_granted_scopes")).toBe("false");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("state")).toBe("signed-state-123");
  });

  it("ensures folder with escaped query and creates it when absent", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ files: [] }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "folder-123", name: "Lector's" }), { status: 200 }),
      );
    const client = createTestClient(fetchMock);

    const result = await client.ensureFolder({
      accessToken: FAKE_ACCESS_TOKEN,
      name: "Lector's",
      parentId: "root",
    });
    expect(result).toEqual({ id: "folder-123", name: "Lector's", created: true });

    const listUrl = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(listUrl.searchParams.get("q")).toContain("name = 'Lector\\'s'");
  });

  it("revokes token and handles already-revoked invalid_token cleanly", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("", { status: 200 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "invalid_token" }), { status: 400 }),
      );
    const client = createTestClient(fetchMock);

    expect(await client.revokeToken(FAKE_REFRESH_TOKEN)).toEqual({
      revoked: true,
      alreadyRevoked: false,
    });
    expect(await client.revokeToken(FAKE_REFRESH_TOKEN)).toEqual({
      revoked: true,
      alreadyRevoked: true,
    });
  });

  it("uses redirect: error on binary download and rejects redirects without leaking tokens", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementationOnce(async (_url, init) => {
      expect(init?.redirect).toBe("error");
      throw new TypeError(`redirect blocked for bearer ${FAKE_ACCESS_TOKEN}`);
    });
    const client = createTestClient(fetchMock);

    let caught: Error | undefined;
    try {
      await client.downloadFileStream({ accessToken: FAKE_ACCESS_TOKEN, fileId: "file-1" });
    } catch (err) {
      caught = err as Error;
    }

    expect(caught).toBeInstanceOf(GoogleDriveClientError);
    expect((caught as GoogleDriveClientError).code).toBe("REDIRECT_BLOCKED");
    expect(caught?.message).not.toContain(FAKE_ACCESS_TOKEN);
  });

  it("aborts downloads exceeding 50 MiB via Content-Length or streamed byte cap", async () => {
    const oversizedHeaderFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response("tiny", {
        status: 200,
        headers: { "content-length": String(GOOGLE_DRIVE_MAX_BINARY_BYTES + 1) },
      }),
    );
    const client1 = createTestClient(oversizedHeaderFetch);
    await expect(
      client1.downloadFileStream({ accessToken: FAKE_ACCESS_TOKEN, fileId: "big-file" }),
    ).rejects.toThrowError(GoogleDriveClientError);

    // Streaming cap with small custom maxBytes
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(10));
        controller.enqueue(new Uint8Array(10));
        controller.close();
      },
    });
    const streamingFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(stream, { status: 200 }));
    const client2 = createTestClient(streamingFetch);
    const res = await client2.downloadFileStream({
      accessToken: FAKE_ACCESS_TOKEN,
      fileId: "stream-file",
      maxBytes: 15,
    });
    const reader = res.stream.getReader();
    await reader.read();
    await expect(reader.read()).rejects.toThrowError(GoogleDriveClientError);
  });

  it("uploads multipart file and deletes file without echoing tokens in errors", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: "uploaded-1", name: "book.epub", mimeType: "application/epub+zip" }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        new Response(`Upstream error echoing ${FAKE_ACCESS_TOKEN}`, { status: 502 }),
      );
    const client = createTestClient(fetchMock);

    const uploaded = await client.uploadFile({
      accessToken: FAKE_ACCESS_TOKEN,
      name: "book.epub",
      mimeType: "application/epub+zip",
      parentId: "folder-123",
      data: new Uint8Array([1, 2, 3, 4]),
    });
    expect(uploaded.id).toBe("uploaded-1");

    await expect(
      client.deleteFile({ accessToken: FAKE_ACCESS_TOKEN, fileId: "uploaded-1" }),
    ).resolves.toBeUndefined();

    let caught: Error | undefined;
    try {
      await client.getFileMetadata({ accessToken: FAKE_ACCESS_TOKEN, fileId: "bad-file" });
    } catch (err) {
      caught = err as Error;
    }
    expect(caught).toBeInstanceOf(GoogleDriveClientError);
    expect(caught?.message).not.toContain(FAKE_ACCESS_TOKEN);
  });

  it("C2A-04: rejects CRLF/control chars and unsupported MIME types, normalizes allowed MIME types, and uses CSPRNG boundaries", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(
        async () =>
          new Response(
            JSON.stringify({ id: "uploaded-2", name: "book.pdf", mimeType: "application/pdf" }),
            { status: 200 },
          ),
      );
    const client = createTestClient(fetchMock);

    await expect(
      client.uploadFile({
        accessToken: FAKE_ACCESS_TOKEN,
        name: "evil.epub",
        mimeType: "application/epub+zip\r\nX-Injected: true",
        data: new Uint8Array([1, 2]),
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    await expect(
      client.uploadFile({
        accessToken: FAKE_ACCESS_TOKEN,
        name: "evil.pdf",
        mimeType: "application/pdf\u0000",
        data: new Uint8Array([1, 2]),
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    await expect(
      client.uploadFile({
        accessToken: FAKE_ACCESS_TOKEN,
        name: "evil.svg",
        mimeType: "image/svg+xml",
        data: new Uint8Array([1, 2]),
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(fetchMock).not.toHaveBeenCalled();

    const randomSpy = vi.spyOn(Math, "random");
    await client.uploadFile({
      accessToken: FAKE_ACCESS_TOKEN,
      name: "book-a.pdf",
      mimeType: "APPLICATION/PDF; charset=binary",
      data: new Uint8Array([1, 2, 3]),
    });
    await client.uploadFile({
      accessToken: FAKE_ACCESS_TOKEN,
      name: "book-b.pdf",
      mimeType: "application/pdf",
      data: new Uint8Array([4, 5, 6]),
    });
    expect(randomSpy).not.toHaveBeenCalled();
    randomSpy.mockRestore();

    const ct1 = new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("content-type") ?? "";
    const ct2 = new Headers(fetchMock.mock.calls[1]?.[1]?.headers).get("content-type") ?? "";
    const b1 = ct1.split("boundary=")[1] ?? "";
    const b2 = ct2.split("boundary=")[1] ?? "";
    expect(b1).toMatch(/^lector_drive_[0-9a-f]{32}$/);
    expect(b2).toMatch(/^lector_drive_[0-9a-f]{32}$/);
    expect(b1).not.toBe(b2);

    const body1 = Buffer.from(fetchMock.mock.calls[0]?.[1]?.body as Uint8Array).toString("utf8");
    expect(body1).toContain('"mimeType":"application/pdf"');
    expect(body1).toContain("Content-Type: application/pdf\r\n\r\n");
    expect(body1).not.toContain("charset=binary");
  });
});
