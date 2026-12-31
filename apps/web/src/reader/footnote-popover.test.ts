import { describe, expect, it } from "vitest";
import {
  clampPopoverPosition,
  deriveReferenceLabel,
  detectFootnoteLink,
  normalizeReferenceSnippet,
} from "./footnote-detector.js";

describe("footnote-detector", () => {
  it("detects epub:type, role, class, fragment, backlink, and superscript links", () => {
    expect(detectFootnoteLink({ epubType: "noteref", href: "#n1", text: "1" })).toEqual({
      isReference: true,
      kind: "footnote",
    });
    expect(detectFootnoteLink({ role: "doc-noteref", href: "ch1.xhtml#x" })).toEqual({
      isReference: true,
      kind: "footnote",
    });
    expect(detectFootnoteLink({ className: "endnote-link", href: "#en1" })).toEqual({
      isReference: true,
      kind: "endnote",
    });
    expect(detectFootnoteLink({ className: "cite-ref", href: "#bib3" })).toEqual({
      isReference: true,
      kind: "citation",
    });
    expect(detectFootnoteLink({ role: "doc-backlink", href: "#ref1" })).toEqual({
      isReference: true,
      kind: "backlink",
    });
    expect(detectFootnoteLink({ href: "#fn-12" })).toEqual({
      isReference: true,
      kind: "footnote",
    });
    expect(detectFootnoteLink({ href: "#p99", isSuperscript: true, text: "*" })).toEqual({
      isReference: true,
      kind: "footnote",
    });
    expect(detectFootnoteLink({ href: "#chapter-3", text: "Chapter 3" })).toEqual({
      isReference: false,
      kind: "reference",
    });
  });

  it("normalizes and bounds snippets safely", () => {
    expect(normalizeReferenceSnippet("  <p>Hello <b>world</b> &amp; friends!</p>  ")).toBe(
      "Hello world & friends!",
    );
    const long = "word ".repeat(120);
    const bounded = normalizeReferenceSnippet(long, 80);
    expect(bounded.length).toBeLessThanOrEqual(80);
    expect(bounded.endsWith("…")).toBe(true);
    expect(normalizeReferenceSnippet("A &#9999999; &#x110000; &#xD800; &#xDFFF; &#65; B")).toBe(
      "A A B",
    );
  });

  it("derives readable labels from link text, fragment, or kind", () => {
    expect(deriveReferenceLabel(" [2] ", "#fn2", "footnote")).toBe("[2]");
    expect(deriveReferenceLabel("", "#endnote-7", "endnote")).toBe("endnote 7");
    expect(deriveReferenceLabel("", "", "citation")).toBe("Citation");
  });

  it("clamps popover position within viewport bounds", () => {
    const below = clampPopoverPosition(
      { top: 100, left: 200, width: 20, height: 16 },
      { width: 800, height: 600 },
      { width: 320, height: 180 },
    );
    expect(below.placement).toBe("below");
    expect(below.top).toBe(124);
    expect(below.left).toBe(50);

    const above = clampPopoverPosition(
      { top: 520, left: 780, width: 16, height: 16 },
      { width: 800, height: 600 },
      { width: 320, height: 180 },
    );
    expect(above.placement).toBe("above");
    expect(above.left).toBe(800 - 320 - 12);
    expect(above.top).toBeLessThan(520);

    const centered = clampPopoverPosition(
      undefined,
      { width: 800, height: 600 },
      { width: 320, height: 180 },
    );
    expect(centered.top).toBe(210);
    expect(centered.left).toBe(240);
  });
});
