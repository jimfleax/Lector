import { describe, expect, it } from "vitest";
import { buildExtractedSurfaceFromContent } from "./dom-text-extractor.js";

function makeFakeDomContent(options: {
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly items: ReadonlyArray<{
    readonly text: string;
    readonly rect: {
      left: number;
      top: number;
      right: number;
      bottom: number;
      width: number;
      height: number;
    };
  }>;
}) {
  const nodes = options.items.map((item) => ({
    nodeType: 3,
    nodeValue: item.text,
    length: item.text.length,
    parentElement: {
      tagName: "P",
      getAttribute: () => null,
      hasAttribute: () => false,
      closest: () => null,
      parentElement: null,
    },
    __rect: item.rect,
  }));

  let cursor = -1;
  const fakeDoc = {
    defaultView: {
      innerWidth: options.innerWidth,
      innerHeight: options.innerHeight,
    },
    createTreeWalker: () => ({
      nextNode: () => {
        cursor += 1;
        return nodes[cursor] ?? null;
      },
    }),
    createRange: () => {
      let startNode: (typeof nodes)[number] | null = null;
      return {
        setStart: (n: (typeof nodes)[number]) => {
          startNode = n;
        },
        setEnd: () => {},
        getBoundingClientRect: () =>
          startNode?.__rect ?? { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 },
      };
    },
  };

  return {
    kind: "dom" as const,
    doc: fakeDoc,
    root: { tagName: "BODY" },
  };
}

describe("buildExtractedSurfaceFromContent", () => {
  it("extracts plain-text engine content cleanly for PDF/HTML with zero DOM required", () => {
    const surface = buildExtractedSurfaceFromContent({
      kind: "text",
      text: "First sentence here. Second sentence follows.",
    });

    expect(surface).not.toBeNull();
    expect(surface?.doc).toBeNull();
    expect(surface?.root).toBeNull();
    expect(surface?.nodeSpans).toEqual([]);
    expect(surface?.startSentenceIndex).toBe(0);
    expect(surface?.sentences.map((s) => s.text)).toEqual([
      "First sentence here.",
      "Second sentence follows.",
    ]);
  });

  it("picks the first sentence visible inside the iframe viewport for multi-column EPUB spreads", () => {
    const content = makeFakeDomContent({
      innerWidth: 800,
      innerHeight: 600,
      items: [
        {
          text: "Previous column sentence.",
          rect: { left: -780, top: 40, right: -40, bottom: 70, width: 740, height: 30 },
        },
        {
          text: "Current visible sentence.",
          rect: { left: 40, top: 40, right: 760, bottom: 70, width: 720, height: 30 },
        },
      ],
    });

    const surface = buildExtractedSurfaceFromContent(content);
    expect(surface).not.toBeNull();
    expect(surface?.startSentenceIndex).toBe(1);
    expect(surface?.sentences[1]?.text).toBe("Current visible sentence.");
  });

  it("uses visibleStartRange DOM boundary comparison for paginated EPUB even when iframeInnerWidth spans the whole chapter", () => {
    const fresh = makeFakeDomContent({
      innerWidth: 8387,
      innerHeight: 518,
      items: [
        {
          text: "Page one opening sentence.",
          rect: { left: 35, top: 40, right: 430, bottom: 70, width: 395, height: 30 },
        },
        {
          text: "Page three visible sentence.",
          rect: { left: 1900, top: 40, right: 2300, bottom: 70, width: 400, height: 30 },
        },
      ],
    });

    // Track node identity by text content for DOM order comparison
    const orderMap = new Map<string, number>([
      ["Page one opening sentence.", 0],
      ["Page three visible sentence.", 1],
    ]);
    const rawCreateRange = fresh.doc.createRange;
    fresh.doc.createRange = () => {
      let startOrder = 0;
      const base = rawCreateRange();
      return {
        setStart: (n) => {
          startOrder = orderMap.get(n.nodeValue) ?? 0;
          base.setStart(n);
        },
        setEnd: () => {},
        getBoundingClientRect: () => base.getBoundingClientRect(),
        __getOrder: () => startOrder,
      };
    };

    const visibleStartRange = {
      startContainer: { ownerDocument: fresh.doc },
      compareBoundaryPoints: (how: number, sentenceRange: { __getOrder: () => number }) => {
        // DOM spec: visible.compareBoundaryPoints(Range.END_TO_START = 3, sentence) compares
        // visible.start vs sentence.end. Visible starts at order 1:
        // sentence 0 ends at/before visible.start (+1); sentence 1 ends after visible.start (-1).
        if (how !== 3) {
          throw new Error(`Expected Range.END_TO_START (3), got ${how}`);
        }
        return 1 > sentenceRange.__getOrder() ? 1 : -1;
      },
    };

    const surface = buildExtractedSurfaceFromContent({
      ...fresh,
      visibleStartRange,
      isPaginated: true,
    });
    expect(surface).not.toBeNull();
    expect(surface?.isPaginated).toBe(true);
    expect(surface?.startSentenceIndex).toBe(1);
    expect(surface?.sentences[1]?.text).toBe("Page three visible sentence.");
  });

  it("returns null for empty text content", () => {
    expect(buildExtractedSurfaceFromContent({ kind: "text", text: "   " })).toBeNull();
    expect(buildExtractedSurfaceFromContent(null)).toBeNull();
  });
});
