import { describe, expect, it } from "vitest";
import type { ReaderDecoration } from "./contracts.js";
import {
  DARK_HIGHLIGHT_BG,
  LIGHT_HIGHLIGHT_BG,
  applyHighlightMarksToRoot,
  findQuoteRangeInText,
  resolveHighlightBackground,
} from "./highlight-marks.js";

type TestMarkDomRoot = NonNullable<Parameters<typeof applyHighlightMarksToRoot>[0]>;

describe("highlight-marks", () => {
  it("resolves theme-aware background colors for light and dark themes", () => {
    expect(resolveHighlightBackground("yellow", false)).toBe(LIGHT_HIGHLIGHT_BG.yellow);
    expect(resolveHighlightBackground("blue", true)).toBe(DARK_HIGHLIGHT_BG.blue);
    expect(resolveHighlightBackground("pink", false)).toBe(LIGHT_HIGHLIGHT_BG.pink);
    expect(resolveHighlightBackground("unknown", false)).toBe(LIGHT_HIGHLIGHT_BG.yellow);
  });

  it("matches exact quotes and collapses whitespace across line breaks", () => {
    const text = "The fog rolled\n   over the harbor, leaving quiet lanterns.";
    const match = findQuoteRangeInText(text, "rolled over the harbor");
    expect(match).not.toBeNull();
    expect(text.slice(match?.start ?? 0, match?.end ?? 0)).toBe("rolled\n   over the harbor");
  });

  it("disambiguates repeated quotes using prefix and suffix context", () => {
    const text = "First calm light touched the river. Later a bright light touched the old window.";
    const second = findQuoteRangeInText(text, "light", "bright", "touched the old");
    expect(second).not.toBeNull();
    expect(text.slice(0, second?.start ?? 0).endsWith("bright ")).toBe(true);
  });

  it("returns null for blank or missing quotes", () => {
    expect(findQuoteRangeInText("Hello world", "   ")).toBeNull();
    expect(findQuoteRangeInText("Hello world", "absent")).toBeNull();
  });

  it("never nests <mark> inside <mark> when highlights share start offset or overlap", () => {
    interface FakeNode {
      readonly nodeType: number;
      parentNode: FakeElement | null;
      textContent: string | null;
      tagName?: string;
      attrs?: Record<string, string>;
      style?: {
        backgroundColor: string;
        color: string;
        borderRadius: string;
        padding: string;
        cursor: string;
      };
      children?: FakeNode[];
      splitText?: (offset: number) => FakeNode;
      setAttribute?: (name: string, value: string) => void;
      appendChild?: (child: FakeNode) => FakeNode;
      insertBefore?: (child: FakeNode, ref: FakeNode) => FakeNode;
      replaceChild?: (newChild: FakeNode, oldChild: FakeNode) => FakeNode;
      parentElement?: FakeElement | null;
    }

    interface FakeElement extends FakeNode {
      tagName: string;
      attrs: Record<string, string>;
      children: FakeNode[];
      appendChild: (child: FakeNode) => FakeNode;
    }

    const createTextNode = (initial: string): FakeNode => {
      const node: FakeNode = {
        nodeType: 3,
        parentNode: null,
        parentElement: null,
        textContent: initial,
        splitText(offset: number): FakeNode {
          const cur = node.textContent ?? "";
          const tail = createTextNode(cur.slice(offset));
          node.textContent = cur.slice(0, offset);
          const parent = node.parentNode;
          if (parent) {
            const idx = parent.children.indexOf(node);
            parent.children.splice(idx + 1, 0, tail);
            tail.parentNode = parent;
            tail.parentElement = parent;
          }
          return tail;
        },
      };
      return node;
    };

    const createElement = (tagName: string): FakeElement => {
      const el: FakeElement = {
        nodeType: 1,
        tagName: tagName.toUpperCase(),
        parentNode: null,
        parentElement: null,
        textContent: null,
        attrs: {},
        style: { backgroundColor: "", color: "", borderRadius: "", padding: "", cursor: "" },
        children: [],
        setAttribute(name: string, value: string) {
          el.attrs[name] = value;
        },
        appendChild(child: FakeNode) {
          if (child.parentNode) {
            const oldIdx = child.parentNode.children.indexOf(child);
            if (oldIdx >= 0) child.parentNode.children.splice(oldIdx, 1);
          }
          el.children.push(child);
          child.parentNode = el;
          child.parentElement = el;
          return child;
        },
        insertBefore(child: FakeNode, ref: FakeNode) {
          if (child.parentNode) {
            const oldIdx = child.parentNode.children.indexOf(child);
            if (oldIdx >= 0) child.parentNode.children.splice(oldIdx, 1);
          }
          const idx = el.children.indexOf(ref);
          if (idx >= 0) el.children.splice(idx, 0, child);
          else el.children.push(child);
          child.parentNode = el;
          child.parentElement = el;
          return child;
        },
        replaceChild(newChild: FakeNode, oldChild: FakeNode) {
          const idx = el.children.indexOf(oldChild);
          if (idx >= 0) el.children[idx] = newChild;
          newChild.parentNode = el;
          newChild.parentElement = el;
          return oldChild;
        },
      };
      return el;
    };

    const rootEl = createElement("div");
    rootEl.appendChild(createTextNode("Alpha beta gamma delta epsilon."));

    const collectTextNodes = (node: FakeNode, out: FakeNode[] = []): FakeNode[] => {
      if (node.nodeType === 3) out.push(node);
      else if (node.children) {
        for (const child of node.children) collectTextNodes(child, out);
      }
      return out;
    };

    const doc = {
      createElement: (tag: string) => createElement(tag),
      createTreeWalker: (r: TestMarkDomRoot) => {
        const nodes = collectTextNodes(r as unknown as FakeNode);
        let idx = 0;
        return {
          nextNode: () => (idx < nodes.length ? nodes[idx++] : null),
        };
      },
    };

    const root = Object.assign(rootEl, {
      ownerDocument: doc,
      querySelectorAll: () => [],
    }) as unknown as TestMarkDomRoot;

    const makeDec = (
      id: string,
      startOffset: number,
      endOffset: number,
      color: string,
    ): ReaderDecoration => ({
      id,
      kind: "highlight",
      color,
      anchor: {
        format: "txt",
        version: 1,
        payload: { kind: "txt", startOffset, endOffset },
      },
    });

    // Two highlights share startOffset=6 (one contained in the other) + a partial overlap [12, 22].
    const count = applyHighlightMarksToRoot(
      root,
      [
        makeDec("short", 6, 10, "yellow"),
        makeDec("long", 6, 16, "blue"),
        makeDec("partial", 12, 22, "green"),
      ],
      false,
    );
    expect(count).toBe(3);

    const marks = rootEl.children.filter((c) => c.tagName === "MARK") as FakeElement[];
    expect(marks.length).toBe(2);
    expect(marks[0]?.attrs["data-lector-highlight-id"]).toBe("long");
    expect(marks[1]?.attrs["data-lector-highlight-id"]).toBe("partial");
    for (const mark of marks) {
      for (const child of mark.children) {
        expect(child.tagName).not.toBe("MARK");
      }
    }
    const reconstructed = collectTextNodes(rootEl)
      .map((n) => n.textContent ?? "")
      .join("");
    expect(reconstructed).toBe("Alpha beta gamma delta epsilon.");
  });
});
