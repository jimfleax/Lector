import type { SyncConflict } from "@lector/contracts";
import { createInMemoryOpfsBackend } from "@lector/platform-web";
import type { SyncOperation } from "@lector/sync-core";
import { SyncCoordinator } from "@lector/sync-core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { ConflictResolutionPanel } from "./ConflictResolutionPanel.js";

function renderWithMenu(node: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(ContextMenuProvider, null, node));
}
import { LogoutWarningDialog, LogoutWarningDialogBody } from "./LogoutWarningDialog.js";
import { OfflineStoragePanel } from "./OfflineStoragePanel.js";
import { SyncStatusBar } from "./SyncStatusBar.js";
import { SyncApiError, createSyncApiClient } from "./api.js";
import {
  createIdbCursorAdapter,
  createSyncTransportAdapter,
  deriveSyncStatus,
  deriveSyncStatusLabel,
  extractConflictText,
  runLogoutGate,
  summarizeChangedEntityGroups,
} from "./useSync.js";
import { createPersistentFileStore } from "../library/persistent-file-store.js";

const OP_ID = "11111111-1111-4111-8111-111111111111";
const ENTITY_ID = "22222222-2222-4222-8222-222222222222";
const CONFLICT_ID = "33333333-3333-4333-8333-333333333333";
const BOOK_ID = "44444444-4444-4444-8444-444444444444";
const REQ_ID = "99999999-9999-4999-8999-999999999999";
const ISO_NOW = "2026-12-27T12:00:00.000Z";

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeConflict(overrides: Partial<SyncConflict> = {}): SyncConflict {
  return {
    conflictId: CONFLICT_ID,
    entityType: "annotation",
    entityPublicId: ENTITY_ID,
    status: "open",
    serverSnapshot: { note: "Server note text" },
    clientPayload: { note: "Device note text" },
    serverRevision: 3,
    baseRevision: 2,
    deviceId: "device-1",
    createdAt: ISO_NOW,
    ...overrides,
  };
}

function makePendingOp(overrides: Partial<SyncOperation> = {}): SyncOperation {
  return {
    operationId: OP_ID,
    deviceId: "device-1",
    sequence: 1,
    entityType: "annotation",
    entityPublicId: ENTITY_ID,
    operationType: "update",
    baseRevision: 1,
    payload: { note: "Offline edit" },
    createdAt: ISO_NOW,
    status: "pending",
    retryCount: 0,
    ...overrides,
  };
}

describe("SyncApiClient", () => {
  it("pushes operations with credentials and X-CSRF-Token and parses Zod response", async () => {
    const fetchFn = vi.fn<typeof fetch>(async () =>
      makeJsonResponse({
        data: {
          results: [
            {
              operationId: OP_ID,
              status: "applied",
              serverRevision: 2,
            },
          ],
          serverTime: ISO_NOW,
        },
        meta: { requestId: REQ_ID },
      }),
    );

    const api = createSyncApiClient({
      baseUrl: "https://api.example.com",
      fetchFn,
      getCookie: () => "csrf-abc",
    });

    const result = await api.pushSyncOperations({
      operations: [
        {
          operationId: OP_ID,
          deviceId: "device-1",
          sequence: 1,
          entityType: "annotation",
          entityPublicId: ENTITY_ID,
          operationType: "update",
          baseRevision: 1,
          payload: { note: "hello" },
          createdAt: ISO_NOW,
        },
      ],
    });

    expect(result.results[0]?.status).toBe("applied");
    const firstCall = fetchFn.mock.calls[0];
    if (!firstCall) {
      throw new Error("Expected fetch call");
    }
    const [url, init] = firstCall;
    expect(url).toBe("https://api.example.com/sync/push");
    expect(init?.credentials).toBe("include");
    const headers = init?.headers as Headers;
    expect(headers.get("X-CSRF-Token")).toBe("csrf-abc");
  });

  it("sends X-CSRF-Token from __Host-lector_csrf cookie on pushSyncOperations", async () => {
    const fetchFn = vi.fn<typeof fetch>(async () =>
      makeJsonResponse({
        data: {
          results: [{ operationId: OP_ID, status: "applied", serverRevision: 2 }],
          serverTime: ISO_NOW,
        },
        meta: { requestId: REQ_ID },
      }),
    );

    const api = createSyncApiClient({
      baseUrl: "https://api.example.com",
      fetchFn,
      getCookie: () => "__Host-lector_csrf=secure-sync-csrf",
    });

    await api.pushSyncOperations({
      operations: [
        {
          operationId: OP_ID,
          deviceId: "device-1",
          sequence: 1,
          entityType: "annotation",
          entityPublicId: ENTITY_ID,
          operationType: "update",
          baseRevision: 1,
          payload: { note: "hello" },
          createdAt: ISO_NOW,
        },
      ],
    });

    const firstCall = fetchFn.mock.calls[0];
    if (!firstCall) {
      throw new Error("Expected fetch call");
    }
    const [, init] = firstCall;
    expect(new Headers(init?.headers).get("X-CSRF-Token")).toBe("secure-sync-csrf");
  });

  it("pulls changes, gets status, lists conflicts, and resolves conflict without /sync/ack", async () => {
    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes("/sync/pull")) {
        return makeJsonResponse({
          data: {
            items: [],
            nextCursor: "cur-1",
            hasMore: false,
            serverTime: ISO_NOW,
          },
          meta: { requestId: REQ_ID },
        });
      }
      if (url.includes("/sync/status")) {
        return makeJsonResponse({
          data: {
            serverTime: ISO_NOW,
            openConflictCount: 1,
            lastAppliedAt: ISO_NOW,
            serverSchemaVersion: 1,
          },
          meta: { requestId: REQ_ID },
        });
      }
      if (url.includes("/sync/conflicts/") && url.endsWith("/resolve")) {
        return makeJsonResponse({
          data: makeConflict({ status: "resolved", resolution: "keep_device" }),
          meta: { requestId: REQ_ID },
        });
      }
      if (url.includes("/sync/conflicts")) {
        return makeJsonResponse({
          data: [makeConflict()],
          meta: { requestId: REQ_ID, nextCursor: null },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const api = createSyncApiClient({
      baseUrl: "https://api.example.com/",
      fetchFn,
      getCsrfToken: () => "csrf-token",
    });

    const pulled = await api.pullSyncChanges({ limit: 25 });
    expect(pulled.nextCursor).toBe("cur-1");

    const status = await api.getSyncStatus();
    expect(status.openConflictCount).toBe(1);

    const conflicts = await api.listSyncConflicts({ status: "open" });
    expect(conflicts.items).toHaveLength(1);

    const resolved = await api.resolveSyncConflict(CONFLICT_ID, {
      choice: "keep_device",
      expectedServerRevision: 3,
    });
    expect(resolved.status).toBe("resolved");

    const calledUrls = fetchFn.mock.calls.map(([u]) => String(u));
    expect(calledUrls.some((u) => u.includes("/sync/ack"))).toBe(false);
    expect("ackSync" in api).toBe(false);
  });

  it("throws SyncApiError on 401 response", async () => {
    const fetchFn = vi.fn<typeof fetch>(async () =>
      makeJsonResponse(
        {
          error: {
            code: "UNAUTHENTICATED",
            message: "Session expired",
            requestId: REQ_ID,
          },
        },
        401,
      ),
    );

    const api = createSyncApiClient({ baseUrl: "https://api.example.com", fetchFn });
    await expect(api.getSyncStatus()).rejects.toMatchObject({
      name: "SyncApiError",
      status: 401,
      code: "UNAUTHENTICATED",
    } satisfies Partial<SyncApiError>);
  });
});

describe("SyncCoordinator 401 pause preserves outbox", () => {
  it("pauses with auth_expired on 401 and restores pending operations", async () => {
    let ops: SyncOperation[] = [makePendingOp()];
    const api = {
      pushSyncOperations: vi.fn(async () => {
        throw new SyncApiError(401, "UNAUTHENTICATED", "Expired");
      }),
      pullSyncChanges: vi.fn(),
      getSyncStatus: vi.fn(),
      listSyncConflicts: vi.fn(),
      resolveSyncConflict: vi.fn(),
    };

    const coordinator = new SyncCoordinator({
      outbox: {
        listPending: async () => ops.filter((o) => o.status === "pending"),
        updateOperations: async (updated) => {
          const map = new Map(updated.map((o) => [o.operationId, o]));
          ops = ops.map((o) => map.get(o.operationId) ?? o);
        },
        countPending: async () => ops.filter((o) => o.status === "pending").length,
      },
      cursorStore: {
        getCursor: async () => null,
        applyChangesAndSaveCursor: async () => {},
      },
      transport: createSyncTransportAdapter(api),
    });

    const cycle = await coordinator.syncOnce();
    expect(cycle.status).toBe("paused");
    if (cycle.status === "paused") {
      expect(cycle.reason).toBe("auth_expired");
    }
    expect(ops[0]?.status).toBe("pending");
    expect(coordinator.getState().pausedReason).toBe("auth_expired");
  });
});

describe("Sync status transitions and logout gate", () => {
  it("derives status priority cleanly", () => {
    expect(
      deriveSyncStatus({
        syncing: true,
        online: true,
        pausedReason: null,
        conflictCount: 0,
        errorMessage: null,
      }),
    ).toBe("syncing");
    expect(
      deriveSyncStatus({
        syncing: false,
        online: true,
        pausedReason: "auth_expired",
        conflictCount: 0,
        errorMessage: null,
      }),
    ).toBe("auth_expired");
    expect(
      deriveSyncStatus({
        syncing: false,
        online: false,
        pausedReason: null,
        conflictCount: 0,
        errorMessage: null,
      }),
    ).toBe("offline");
    expect(
      deriveSyncStatus({
        syncing: false,
        online: true,
        pausedReason: null,
        conflictCount: 2,
        errorMessage: null,
      }),
    ).toBe("conflicts");
    expect(
      deriveSyncStatus({
        syncing: false,
        online: true,
        pausedReason: null,
        conflictCount: 0,
        errorMessage: "boom",
      }),
    ).toBe("error");
    expect(
      deriveSyncStatus({
        syncing: false,
        online: true,
        pausedReason: null,
        conflictCount: 0,
        errorMessage: null,
      }),
    ).toBe("idle");
    expect(deriveSyncStatusLabel("auth_expired")).toMatch(/sign in/i);
  });

  it("blocks logout on cancel and proceeds on confirm when pendingCount > 0", async () => {
    const confirmCancel = vi.fn(async () => false);
    expect(await runLogoutGate(3, confirmCancel)).toBe(false);
    expect(confirmCancel).toHaveBeenCalledWith(3);

    const confirmProceed = vi.fn(async () => true);
    expect(await runLogoutGate(2, confirmProceed)).toBe(true);

    const noPrompt = vi.fn(async () => false);
    expect(await runLogoutGate(0, noPrompt)).toBe(true);
    expect(noPrompt).not.toHaveBeenCalled();
  });
});

describe("Sync UI components", () => {
  it("renders SyncStatusBar with status pill, pending count, and Sync now button", () => {
    const html = renderWithMenu(
      createElement(SyncStatusBar, {
        status: "conflicts",
        pendingCount: 3,
        conflictCount: 1,
        lastSyncAt: ISO_NOW,
        errorMessage: null,
        onSyncNow: () => {},
      }),
    );

    expect(html).toContain('aria-label="Sync status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('data-status="conflicts"');
    expect(html).toContain("tabular-nums");
    expect(html).toContain("3 waiting to sync");
    expect(html).toContain("1 item needs your choice");
    expect(html).toContain("Sync now");
  });

  it("renders ConflictResolutionPanel side-by-side with Keep online copy, Keep this device, and Save combined text", () => {
    const conflict = makeConflict();
    expect(extractConflictText(conflict.serverSnapshot)).toBe("Server note text");
    expect(extractConflictText(conflict.clientPayload)).toBe("Device note text");

    const html = renderWithMenu(
      createElement(ConflictResolutionPanel, {
        conflicts: [conflict],
        busy: false,
        errorMessage: "Couldn't save your choice.",
        onResolve: () => {},
      }),
    );

    expect(html).toContain('aria-labelledby="conflict-resolution-heading"');
    expect(html).toContain('id="conflict-resolution-heading"');
    expect(html).toContain('aria-label="Online version"');
    expect(html).toContain('aria-label="This device"');
    expect(html).toContain(`id="merge-${CONFLICT_ID}"`);
    expect(html).toContain("Online version");
    expect(html).toContain("Server note text");
    expect(html).toContain("This device");
    expect(html).toContain("Device note text");
    expect(html).toContain("Keep online copy");
    expect(html).toContain("Keep this device");
    expect(html).toContain("Save combined text");
    expect(html).toContain('aria-label="Keep online copy for note"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("Couldn&#x27;t save your choice.");

    const prefsHtml = renderWithMenu(
      createElement(ConflictResolutionPanel, {
        conflicts: [
          makeConflict({
            entityType: "book_preferences" as SyncConflict["entityType"],
            serverSnapshot: { fontSize: 18 },
            clientPayload: { fontSize: 20 },
          }),
        ],
        busy: false,
        onResolve: () => {},
      }),
    );
    expect(prefsHtml).not.toContain("Save combined text");
    expect(prefsHtml).not.toContain(`id="merge-${CONFLICT_ID}"`);
  });

  it("renders OfflineStoragePanel with quota, persisted status, evicted/re-select badges, and Clear cached file note", () => {
    const html = renderWithMenu(
      createElement(OfflineStoragePanel, {
        quota: {
          supported: true,
          quota: 100 * 1024 * 1024,
          usage: 10 * 1024 * 1024,
          available: 90 * 1024 * 1024,
          lowStorage: false,
        },
        persisted: false,
        entries: [
          {
            publicId: BOOK_ID,
            title: "Discovery of India",
            status: "evicted",
            sizeBytes: 2048,
            updatedAt: ISO_NOW,
          },
        ],
        onRequestPersist: () => {},
        onClearCachedFile: () => {},
        onReselectFile: () => {},
      }),
    );

    expect(html).toContain('aria-label="Offline storage"');
    expect(html).toContain('data-slot="progress"');
    expect(html).toContain('role="progressbar"');
    expect(html).toContain("10%");
    expect(html).toContain("tabular-nums");
    expect(html).toContain("Keep files saved offline");
    expect(html).toContain("Removed");
    expect(html).toContain("Choose file again");
    expect(html).toContain("Remove from device");
    expect(html).toContain('aria-label="Remove Discovery of India from device"');
    expect(html).toContain('aria-label="Choose file again for Discovery of India"');
    expect(html).not.toContain(`>${BOOK_ID}<`);
    expect(html).toContain("notes");
    expect(html).toContain("progress");

    const checkingHtml = renderWithMenu(
      createElement(OfflineStoragePanel, {
        quota: null,
        persisted: null,
        entries: [],
        onRequestPersist: () => {},
        onClearCachedFile: () => {},
        onReselectFile: () => {},
      }),
    );
    expect(checkingHtml).toContain("Checking…");
    expect(checkingHtml).not.toContain("Browser may clear when low on space");
    expect(checkingHtml).not.toContain("Space used: Unavailable");
  });

  it("renders LogoutWarningDialog only when open and pendingCount > 0 via Radix AlertDialog", () => {
    const closedHtml = renderToStaticMarkup(
      createElement(LogoutWarningDialog, {
        open: false,
        pendingCount: 2,
        onCancel: () => {},
        onConfirm: () => {},
      }),
    );
    expect(closedHtml).toBe("");

    const openHtml = renderToStaticMarkup(
      createElement(LogoutWarningDialog, {
        open: true,
        pendingCount: 2,
        onCancel: () => {},
        onConfirm: () => {},
      }),
    );
    expect(openHtml).not.toContain("fixed inset-0");

    const bodyHtml = renderToStaticMarkup(
      createElement(LogoutWarningDialogBody, {
        pendingCount: 2,
        onCancel: () => {},
        onConfirm: () => {},
      }),
    );
    expect(bodyHtml).toContain("2");
    expect(bodyHtml).toContain("Cancel");
    expect(bodyHtml).toContain("Sign out anyway");
  });
});

describe("PersistentFileStore", () => {
  it("falls back to in-memory SessionFileStore when OPFS is unavailable", async () => {
    const store = createPersistentFileStore({ opfsAvailable: false });
    expect(store.backend).toBe("memory");

    const file = new File(["Hello world reader text"], "sample.txt", { type: "text/plain" });
    store.set(BOOK_ID, file);
    expect(store.has(BOOK_ID)).toBe(true);
    expect(store.get(BOOK_ID)?.name).toBe("sample.txt");

    await store.clearCachedFile(BOOK_ID);
    expect(store.has(BOOK_ID)).toBe(false);
  });

  it("validates with validateImportFile, detects evicted files, and preserves metadata on re-select", async () => {
    const backend = createInMemoryOpfsBackend({
      quota: 50 * 1024 * 1024,
      usage: 0,
      persistResult: true,
    });
    const meta = new Map<
      string,
      {
        publicId: string;
        status: "downloaded" | "downloading" | "partial" | "evicted" | "missing" | "failed";
        sha256?: string;
        sizeBytes?: number;
        expectedBytes?: number;
        contentType?: string;
        verifiedAt?: string;
        updatedAt: string;
        errorCode?: string;
      }
    >();
    const metaStore = {
      getBinaryMeta: async (id: string) => meta.get(id) ?? null,
      putBinaryMeta: async (rec: typeof meta extends Map<string, infer V> ? V : never) => {
        meta.set(rec.publicId, rec);
      },
      listBinaryMeta: async () => Array.from(meta.values()),
      deleteBinaryMeta: async (id: string) => {
        meta.delete(id);
      },
    };

    const store = createPersistentFileStore({
      opfsBackend: backend,
      metaStore,
      opfsAvailable: true,
    });
    expect(store.backend).toBe("opfs");

    const validTxt = new File(["Hello Lector offline text"], "book.txt", { type: "text/plain" });
    const saved = await store.saveFile(BOOK_ID, validTxt);
    expect(saved.status).toBe("downloaded");
    expect(saved.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(await store.getBinaryMeta(BOOK_ID)).toMatchObject({ status: "downloaded" });

    // Reject invalid file (wrong extension / empty)
    const emptyFile = new File([], "empty.txt", { type: "text/plain" });
    await expect(store.saveFile(BOOK_ID, emptyFile)).rejects.toThrow();

    // Simulate browser eviction of OPFS binary while keeping metadata
    await backend.deleteFile(`books/${BOOK_ID}.bin`);
    const evicted = await store.reconcileEvictions();
    expect(evicted).toEqual([BOOK_ID]);
    const evictedMeta = await store.getBinaryMeta(BOOK_ID);
    expect(evictedMeta?.status).toBe("evicted");
    expect(evictedMeta?.sha256).toBe(saved.sha256);

    // Re-select file restores downloaded status while preserving metadata record
    const reselected = await store.saveFile(BOOK_ID, validTxt);
    expect(reselected.status).toBe("downloaded");
    expect(reselected.sha256).toBe(saved.sha256);
  });
});

describe("sync remote change propagation", () => {
  it("groups pulled entity types into UI refresh buckets", () => {
    expect(summarizeChangedEntityGroups([])).toEqual({
      annotations: false,
      vocabulary: false,
      library: false,
      activity: false,
    });

    expect(summarizeChangedEntityGroups(["annotation", "vocabulary_entry"])).toEqual({
      annotations: true,
      vocabulary: true,
      library: false,
      activity: false,
    });

    expect(summarizeChangedEntityGroups(["book", "reading_goal"])).toEqual({
      annotations: false,
      vocabulary: false,
      library: true,
      activity: true,
    });

    expect(summarizeChangedEntityGroups(["collection_membership", "reading_session"])).toEqual({
      annotations: false,
      vocabulary: false,
      library: true,
      activity: true,
    });
  });

  it("notifies onChangesApplied only when non-empty remote changes are persisted", async () => {
    const putEntity = vi.fn(async () => {});
    const deleteEntity = vi.fn(async () => {});
    const setCursor = vi.fn(async () => {});
    const onChangesApplied = vi.fn();

    const fakeStore = {
      getSyncMeta: async () => ({ cursor: null, deviceId: "d1", lastSequence: 0 }),
      putEntity,
      deleteEntity,
      setCursor,
    } as unknown as Parameters<typeof createIdbCursorAdapter>[0];

    const adapter = createIdbCursorAdapter(fakeStore, onChangesApplied);

    await adapter.applyChangesAndSaveCursor([], "cursor-1");
    expect(onChangesApplied).not.toHaveBeenCalled();

    await adapter.applyChangesAndSaveCursor(
      [
        {
          entityType: "annotation",
          entityPublicId: ENTITY_ID,
          operationType: "update",
          revision: 2,
          payload: { note: "From device B" },
          updatedAt: ISO_NOW,
        },
        {
          entityType: "vocabulary_entry",
          entityPublicId: BOOK_ID,
          operationType: "delete",
          revision: 3,
          payload: {},
          updatedAt: ISO_NOW,
        },
      ],
      "cursor-2",
    );

    expect(putEntity).toHaveBeenCalledTimes(1);
    expect(deleteEntity).toHaveBeenCalledTimes(1);
    expect(setCursor).toHaveBeenCalledTimes(2);
    expect(onChangesApplied).toHaveBeenCalledTimes(1);
    expect(onChangesApplied).toHaveBeenCalledWith(["annotation", "vocabulary_entry"]);
  });
});
