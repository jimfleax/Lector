import { describe, expect, it } from "vitest";
import {
  ANCHOR_STATES,
  type AnchorState,
  ANNOTATION_TYPES,
  type AnnotationRecord,
  type AnnotationType,
  canApplyRevision,
  defaultColorForAnnotationType,
  HIGHLIGHT_COLORS,
  type HighlightColor,
  isAnchorState,
  isAnnotationType,
  isDeleted,
  isHighlightColor,
  MAX_ANNOTATION_NOTE_LENGTH,
  MAX_ANNOTATION_SELECTED_TEXT_LENGTH,
  nextRevision,
  validateAnnotationNote,
  validateAnnotationSelectedText,
} from "./index.js";

function makeAnnotation(overrides: Partial<AnnotationRecord> = {}): AnnotationRecord {
  const now = new Date("2026-12-27T10:00:00.000Z");
  return {
    publicId: "aaaa1111-1111-4111-8111-111111111111",
    ownerId: "11111111-1111-4111-8111-111111111111",
    bookId: "22222222-2222-4222-8222-222222222222",
    type: "highlight",
    selectedText: "Fear is the mind-killer.",
    note: "Key litany quote",
    location: { kind: "epub", cfi: "epubcfi(/6/4!/4/2/1:0)" },
    color: "yellow",
    anchorState: "resolved",
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    revision: 1,
    schemaVersion: 1,
    ...overrides,
  };
}

describe("annotation domain enums and record", () => {
  it("exposes exact annotation types, highlight colors, and anchor states", () => {
    const types: readonly AnnotationType[] = ANNOTATION_TYPES;
    const colors: readonly HighlightColor[] = HIGHLIGHT_COLORS;
    const states: readonly AnchorState[] = ANCHOR_STATES;

    expect(types).toEqual(["highlight", "note", "bookmark"]);
    expect(colors).toEqual(["yellow", "green", "blue", "pink", "purple", "none"]);
    expect(states).toEqual(["resolved", "reanchored", "unresolved"]);
  });

  it("supports AnnotationRecord with exactOptionalPropertyTypes", () => {
    const annotation = makeAnnotation({
      selectedText: undefined,
      note: undefined,
      deletedAt: undefined,
      anchorConfidence: 0.92,
    });
    expect(annotation.type).toBe("highlight");
    expect(annotation.color).toBe("yellow");
    expect(annotation.anchorState).toBe("resolved");
    expect(annotation.anchorConfidence).toBe(0.92);
  });

  it("validates type, color, and anchor state guards", () => {
    expect(isAnnotationType("highlight")).toBe(true);
    expect(isAnnotationType("note")).toBe(true);
    expect(isAnnotationType("bookmark")).toBe(true);
    expect(isAnnotationType("underline")).toBe(false);

    expect(isHighlightColor("yellow")).toBe(true);
    expect(isHighlightColor("green")).toBe(true);
    expect(isHighlightColor("blue")).toBe(true);
    expect(isHighlightColor("pink")).toBe(true);
    expect(isHighlightColor("purple")).toBe(true);
    expect(isHighlightColor("none")).toBe(true);
    expect(isHighlightColor("#ff0000")).toBe(false);
    expect(isHighlightColor("red")).toBe(false);

    expect(isAnchorState("resolved")).toBe(true);
    expect(isAnchorState("reanchored")).toBe(true);
    expect(isAnchorState("unresolved")).toBe(true);
    expect(isAnchorState("pending")).toBe(false);
  });

  it("returns default color per annotation type", () => {
    expect(defaultColorForAnnotationType("highlight")).toBe("yellow");
    expect(defaultColorForAnnotationType("note")).toBe("none");
    expect(defaultColorForAnnotationType("bookmark")).toBe("none");
  });
});

describe("annotation text validation", () => {
  it("accepts valid selectedText including newlines and tabs", () => {
    expect(validateAnnotationSelectedText("Line one\nLine two\tindented")).toEqual({
      ok: true,
      value: "Line one\nLine two\tindented",
    });
  });

  it("rejects selectedText with disallowed control chars or exceeding bounds", () => {
    expect(validateAnnotationSelectedText("bad\u0000text").ok).toBe(false);
    expect(validateAnnotationSelectedText("bad\u007ftext").ok).toBe(false);
    expect(validateAnnotationSelectedText("a".repeat(MAX_ANNOTATION_SELECTED_TEXT_LENGTH)).ok).toBe(
      true,
    );
    expect(
      validateAnnotationSelectedText("a".repeat(MAX_ANNOTATION_SELECTED_TEXT_LENGTH + 1)).ok,
    ).toBe(false);
  });

  it("validates note bounds and rejects disallowed control chars", () => {
    expect(validateAnnotationNote("Helpful note\nwith second line").ok).toBe(true);
    expect(validateAnnotationNote("bad\u0007note").ok).toBe(false);
    expect(validateAnnotationNote("a".repeat(MAX_ANNOTATION_NOTE_LENGTH)).ok).toBe(true);
    expect(validateAnnotationNote("a".repeat(MAX_ANNOTATION_NOTE_LENGTH + 1)).ok).toBe(false);
  });
});

describe("optimistic revision and tombstone helpers", () => {
  it("guards edits with optimistic baseRevision", () => {
    expect(canApplyRevision(1, undefined)).toBe(true);
    expect(canApplyRevision(3, 3)).toBe(true);
    expect(canApplyRevision(3, 2)).toBe(false);
    expect(canApplyRevision(3, 4)).toBe(false);
    expect(canApplyRevision(3, 3.5)).toBe(false);
    expect(canApplyRevision(-1, undefined)).toBe(false);
    expect(canApplyRevision(1.2, undefined)).toBe(false);
  });

  it("increments valid revisions monotonically", () => {
    expect(nextRevision(0)).toBe(1);
    expect(nextRevision(4)).toBe(5);
    expect(() => nextRevision(-1)).toThrow(RangeError);
    expect(() => nextRevision(1.5)).toThrow(RangeError);
  });

  it("detects soft-deleted tombstones", () => {
    expect(isDeleted({ deletedAt: null })).toBe(false);
    expect(isDeleted({ deletedAt: undefined })).toBe(false);
    expect(isDeleted({})).toBe(false);
    expect(isDeleted({ deletedAt: new Date(Number.NaN) })).toBe(false);
    expect(isDeleted({ deletedAt: new Date("2026-12-27T12:00:00.000Z") })).toBe(true);
  });
});
