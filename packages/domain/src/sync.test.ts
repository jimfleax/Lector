import { describe, expect, it } from "vitest";
import {
  OFFLINE_BINARY_STATUSES,
  OUTBOX_OPERATION_STATUSES,
  SYNC_CONFLICT_RESOLUTION_CHOICES,
  SYNC_ENTITY_TYPES,
  SYNC_OPERATION_TYPES,
  classifyNoteConflict,
  isSyncEntityType,
  resolveProgressWinner,
  type BookRecord,
  type CollectionRecord,
} from "./index.js";

describe("sync domain enums and guards", () => {
  it("exposes the closed SYNC_ENTITY_TYPES enum including reading_session", () => {
    expect(SYNC_ENTITY_TYPES).toEqual([
      "book",
      "book_preferences",
      "collection",
      "collection_membership",
      "reading_progress",
      "annotation",
      "vocabulary_entry",
      "reading_goal",
      "reading_session",
    ]);
    expect(isSyncEntityType("annotation")).toBe(true);
    expect(isSyncEntityType("reading_session")).toBe(true);
    expect(isSyncEntityType("unknown_entity")).toBe(false);
  });

  it("exposes closed operation, outbox, binary, and conflict resolution enums", () => {
    expect(SYNC_OPERATION_TYPES).toEqual(["create", "update", "delete", "checkpoint"]);
    expect(OUTBOX_OPERATION_STATUSES).toEqual([
      "pending",
      "in_flight",
      "acknowledged",
      "conflict",
      "failed_permanent",
    ]);
    expect(OFFLINE_BINARY_STATUSES).toEqual([
      "downloaded",
      "downloading",
      "partial",
      "evicted",
      "missing",
      "failed",
    ]);
    expect(SYNC_CONFLICT_RESOLUTION_CHOICES).toEqual([
      "keep_server",
      "keep_device",
      "manual_merge",
    ]);
  });

  it("supports optional deletedAt and revision on BookRecord and CollectionRecord", () => {
    const now = new Date("2026-12-27T12:00:00.000Z");
    const book: BookRecord = {
      publicId: "book-1",
      ownerId: "user-1",
      title: "Sample",
      authors: [],
      format: "epub",
      sources: [],
      status: "reading",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      revision: 1,
      schemaVersion: 1,
    };
    const collection: CollectionRecord = {
      publicId: "col-1",
      ownerId: "user-1",
      name: "Favorites",
      createdAt: now,
      updatedAt: now,
      deletedAt: now,
      revision: 2,
      schemaVersion: 1,
    };
    expect(book.deletedAt).toBeNull();
    expect(book.revision).toBe(1);
    expect(collection.deletedAt).toEqual(now);
    expect(collection.revision).toBe(2);
  });
});

describe("resolveProgressWinner", () => {
  const serverNow = new Date("2026-12-27T12:00:00.000Z");

  it("accepts incoming when no existing progress exists", () => {
    const winner = resolveProgressWinner(
      null,
      {
        bookId: "book-1",
        sourceDeviceId: "dev-a",
        sequence: 1,
        clientUpdatedAt: new Date("2026-12-27T11:59:00.000Z"),
        receivedAt: serverNow,
      },
      serverNow,
    );
    expect(winner).toBe("incoming");
  });

  it("treats same-device older or equal sequence as idempotent no-op", () => {
    const existing = {
      bookId: "book-1",
      sourceDeviceId: "dev-a",
      sequence: 5,
      clientUpdatedAt: new Date("2026-12-27T11:50:00.000Z"),
      receivedAt: new Date("2026-12-27T11:50:01.000Z"),
    };
    expect(
      resolveProgressWinner(
        existing,
        { ...existing, sequence: 4, receivedAt: serverNow },
        serverNow,
      ),
    ).toBe("existing");
    expect(
      resolveProgressWinner(
        existing,
        { ...existing, sequence: 5, receivedAt: serverNow },
        serverNow,
      ),
    ).toBe("existing");
    expect(
      resolveProgressWinner(
        existing,
        { ...existing, sequence: 6, receivedAt: serverNow },
        serverNow,
      ),
    ).toBe("incoming");
  });

  it("uses server receivedAt for cross-device updates", () => {
    const existing = {
      bookId: "book-1",
      sourceDeviceId: "dev-a",
      sequence: 10,
      clientUpdatedAt: new Date("2026-12-27T12:04:00.000Z"),
      receivedAt: new Date("2026-12-27T11:59:00.000Z"),
    };
    const incoming = {
      bookId: "book-1",
      sourceDeviceId: "dev-b",
      sequence: 1,
      clientUpdatedAt: new Date("2026-12-27T11:58:00.000Z"),
      receivedAt: new Date("2026-12-27T12:00:00.000Z"),
    };
    expect(resolveProgressWinner(existing, incoming, serverNow)).toBe("incoming");
    expect(resolveProgressWinner(incoming, existing, serverNow)).toBe("existing");
  });

  it("clamps future client timestamps to serverNow + 5m when breaking receivedAt ties", () => {
    const receivedAt = new Date("2026-12-27T12:00:00.000Z");
    const existing = {
      bookId: "book-1",
      sourceDeviceId: "dev-a",
      sequence: 1,
      clientUpdatedAt: new Date("2026-12-27T12:04:00.000Z"),
      receivedAt,
    };
    const skewedIncoming = {
      bookId: "book-1",
      sourceDeviceId: "dev-b",
      sequence: 2,
      // Clamped to 12:05:00 -> beats 12:04:00
      clientUpdatedAt: new Date("2027-01-01T00:00:00.000Z"),
      receivedAt,
    };
    expect(resolveProgressWinner(existing, skewedIncoming, serverNow)).toBe("incoming");

    // Both exceed +5m so both clamp to 12:05:00 -> tie breaks by sequence (2 > 1)
    const alsoSkewedExisting = {
      ...existing,
      sequence: 3,
      clientUpdatedAt: new Date("2026-12-27T12:06:00.000Z"),
    };
    expect(resolveProgressWinner(alsoSkewedExisting, skewedIncoming, serverNow)).toBe("existing");
  });

  it("breaks full ties deterministically by bookId", () => {
    const ts = new Date("2026-12-27T12:00:00.000Z");
    const a = {
      bookId: "book-a",
      sourceDeviceId: "dev-a",
      sequence: 1,
      clientUpdatedAt: ts,
      receivedAt: ts,
    };
    const b = {
      bookId: "book-b",
      sourceDeviceId: "dev-b",
      sequence: 1,
      clientUpdatedAt: ts,
      receivedAt: ts,
    };
    expect(resolveProgressWinner(a, b, ts)).toBe("incoming");
    expect(resolveProgressWinner(b, a, ts)).toBe("existing");
  });
});

describe("classifyNoteConflict", () => {
  it("allows creating a new note when no existing record exists", () => {
    expect(
      classifyNoteConflict({
        existingRevision: null,
        operationType: "create",
      }),
    ).toEqual({ conflict: false, kind: "apply" });
  });

  it("applies an update when baseRevision matches existing revision", () => {
    expect(
      classifyNoteConflict({
        existingRevision: 3,
        existingDeletedAt: null,
        operationType: "update",
        baseRevision: 3,
      }),
    ).toEqual({ conflict: false, kind: "apply" });
  });

  it("flags stale_revision conflict when baseRevision mismatches or is missing", () => {
    expect(
      classifyNoteConflict({
        existingRevision: 3,
        existingDeletedAt: null,
        operationType: "update",
        baseRevision: 2,
      }),
    ).toEqual({ conflict: true, kind: "stale_revision" });

    expect(
      classifyNoteConflict({
        existingRevision: 3,
        existingDeletedAt: null,
        operationType: "update",
      }),
    ).toEqual({ conflict: true, kind: "stale_revision" });
  });

  it("flags tombstone_edit when editing a soft-deleted note", () => {
    expect(
      classifyNoteConflict({
        existingRevision: 4,
        existingDeletedAt: new Date("2026-12-27T11:00:00.000Z"),
        operationType: "update",
        baseRevision: 3,
      }),
    ).toEqual({ conflict: true, kind: "tombstone_edit" });
  });

  it("flags edit_tombstone when deleting a note with a stale baseRevision", () => {
    expect(
      classifyNoteConflict({
        existingRevision: 5,
        existingDeletedAt: null,
        operationType: "delete",
        baseRevision: 4,
      }),
    ).toEqual({ conflict: true, kind: "edit_tombstone" });
  });

  it("treats delete on an already-deleted note as idempotent no-conflict", () => {
    expect(
      classifyNoteConflict({
        existingRevision: 5,
        existingDeletedAt: new Date("2026-12-27T11:00:00.000Z"),
        operationType: "delete",
        baseRevision: 5,
      }),
    ).toEqual({ conflict: false, kind: "already_deleted" });
  });
});
