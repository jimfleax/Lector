import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type ContextMenuItemDef,
  computeContextMenuPosition,
  copyTextToClipboard,
  normalizeContextMenuItems,
  shouldAllowNativeContextMenu,
} from "./context-menu.js";

function action(id: string, label = id): ContextMenuItemDef {
  return { kind: "action", id, label, onSelect: () => {} };
}

function sep(id: string): ContextMenuItemDef {
  return { kind: "separator", id };
}

interface MockElement {
  tagName: string;
  isContentEditable: boolean;
  parentElement: MockElement | null;
  getAttribute: (name: string) => string | null;
}

function mockElement(opts: {
  tagName?: string;
  attrs?: Record<string, string | null>;
  isContentEditable?: boolean;
  parentElement?: MockElement | null;
}): MockElement {
  return {
    tagName: opts.tagName ?? "DIV",
    isContentEditable: opts.isContentEditable ?? false,
    parentElement: opts.parentElement ?? null,
    getAttribute(name: string) {
      return opts.attrs?.[name] ?? null;
    },
  };
}

describe("computeContextMenuPosition", () => {
  it("places menu at anchor when it fits in viewport", () => {
    const pos = computeContextMenuPosition(
      { x: 100, y: 120 },
      { width: 200, height: 180 },
      { width: 1280, height: 800 },
    );
    expect(pos).toEqual({ left: 100, top: 120, maxHeight: 416 });
  });

  it("flips horizontally when overflowing right edge", () => {
    const pos = computeContextMenuPosition(
      { x: 960, y: 100 },
      { width: 200, height: 180 },
      { width: 1000, height: 800 },
    );
    expect(pos.left).toBe(760);
    expect(pos.top).toBe(100);
  });

  it("flips vertically when overflowing bottom edge", () => {
    const pos = computeContextMenuPosition(
      { x: 100, y: 740 },
      { width: 200, height: 180 },
      { width: 1280, height: 800 },
    );
    expect(pos.left).toBe(100);
    expect(pos.top).toBe(560);
  });

  it("clamps within viewport margin on extreme edges", () => {
    const pos = computeContextMenuPosition(
      { x: -20, y: -15 },
      { width: 220, height: 200 },
      { width: 200, height: 240 },
      8,
    );
    expect(pos.left).toBe(8);
    expect(pos.top).toBe(8);
    expect(pos.maxHeight).toBe(163);
  });

  it("caps maxHeight to min(68% viewport, 416, max(120, viewport - 2*margin))", () => {
    expect(
      computeContextMenuPosition(
        { x: 10, y: 10 },
        { width: 200, height: 900 },
        { width: 1280, height: 1000 },
      ).maxHeight,
    ).toBe(416);

    expect(
      computeContextMenuPosition(
        { x: 10, y: 10 },
        { width: 200, height: 900 },
        { width: 800, height: 500 },
      ).maxHeight,
    ).toBe(340);

    expect(
      computeContextMenuPosition(
        { x: 10, y: 10 },
        { width: 200, height: 900 },
        { width: 320, height: 180 },
        8,
      ).maxHeight,
    ).toBe(122);
  });
});

describe("shouldAllowNativeContextMenu", () => {
  it("returns false for null or non-element targets", () => {
    expect(shouldAllowNativeContextMenu(null)).toBe(false);
    expect(shouldAllowNativeContextMenu({} as EventTarget)).toBe(false);
  });

  it("returns true for INPUT and TEXTAREA", () => {
    expect(
      shouldAllowNativeContextMenu(mockElement({ tagName: "input" }) as unknown as EventTarget),
    ).toBe(true);
    expect(
      shouldAllowNativeContextMenu(mockElement({ tagName: "TEXTAREA" }) as unknown as EventTarget),
    ).toBe(true);
  });

  it("returns true for contenteditable elements and ancestors", () => {
    expect(
      shouldAllowNativeContextMenu(
        mockElement({ attrs: { contenteditable: "true" } }) as unknown as EventTarget,
      ),
    ).toBe(true);
    expect(
      shouldAllowNativeContextMenu(
        mockElement({ attrs: { contenteditable: "" } }) as unknown as EventTarget,
      ),
    ).toBe(true);
    const parent = mockElement({ attrs: { contenteditable: "true" } });
    const child = mockElement({ tagName: "SPAN", parentElement: parent });
    expect(shouldAllowNativeContextMenu(child as unknown as EventTarget)).toBe(true);
  });

  it("returns true for data-native-context-menu='true' on self or ancestor", () => {
    const parent = mockElement({ attrs: { "data-native-context-menu": "true" } });
    const child = mockElement({ tagName: "SPAN", parentElement: parent });
    expect(shouldAllowNativeContextMenu(child as unknown as EventTarget)).toBe(true);
    expect(shouldAllowNativeContextMenu(parent as unknown as EventTarget)).toBe(true);
  });

  it("returns false for regular UI elements", () => {
    const parent = mockElement({ tagName: "DIV" });
    const child = mockElement({ tagName: "BUTTON", parentElement: parent });
    expect(shouldAllowNativeContextMenu(child as unknown as EventTarget)).toBe(false);
  });
});

describe("normalizeContextMenuItems", () => {
  it("removes leading, trailing, and consecutive separators", () => {
    const normalized = normalizeContextMenuItems([
      sep("s1"),
      sep("s2"),
      action("a1"),
      sep("s3"),
      sep("s4"),
      action("a2"),
      sep("s5"),
    ]);
    expect(normalized.map((item) => item.id)).toEqual(["a1", "s3", "a2"]);
  });

  it("returns empty array when given only separators", () => {
    expect(normalizeContextMenuItems([sep("s1"), sep("s2")])).toEqual([]);
  });

  it("preserves labels and submenus", () => {
    const items: ContextMenuItemDef[] = [
      { kind: "label", id: "l1", label: "Group" },
      action("a1"),
      { kind: "submenu", id: "sub1", label: "More", items: [action("nested")] },
    ];
    expect(normalizeContextMenuItems(items).map((item) => item.id)).toEqual(["l1", "a1", "sub1"]);
  });
});

describe("copyTextToClipboard", () => {
  const originalNavigator = globalThis.navigator;

  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(globalThis, "navigator", {
      value: originalNavigator,
      configurable: true,
    });
  });

  it("returns false for empty text", async () => {
    expect(await copyTextToClipboard("")).toBe(false);
  });

  it("uses navigator.clipboard.writeText when available", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    expect(await copyTextToClipboard("hello lector")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("hello lector");
  });

  it("falls back to returning false safely when clipboard API fails without document", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    expect(await copyTextToClipboard("hello")).toBe(false);
  });
});
