import { buildBookMetricsIndex } from "@lector/reader-core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { JumpToLocationDialog, resolveJumpTarget } from "./JumpToLocationDialog.js";

describe("resolveJumpTarget", () => {
  const epubIndex = buildBookMetricsIndex([
    { id: "s0", href: "ch1.xhtml", byteLength: 1500, wordCount: 250 },
    { id: "s1", href: "ch2.xhtml", byteLength: 3000, wordCount: 500 },
  ]);

  it("resolves EPUB location targets to exact section href + progression", () => {
    // Loc 21 -> byte 3000 -> section 1 (ch2.xhtml), global 2/3
    const result = resolveJumpTarget({
      format: "epub",
      metricsIndex: epubIndex,
      targetValue: 21,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.anchor.format).toBe("epub");
    expect(result.anchor.payload.kind).toBe("epub");
    if (result.anchor.payload.kind === "epub") {
      expect(result.anchor.payload.href).toBe("ch2.xhtml");
      expect(result.anchor.payload.progression).toBeCloseTo(3000 / 4500, 5);
    }
    expect(result.percentage).toBe(67);
  });

  it("resolves TXT/HTML location targets to approximate character offset", () => {
    const txtIndex = buildBookMetricsIndex([{ id: "txt", byteLength: 3000, wordCount: 500 }]);
    const result = resolveJumpTarget({
      format: "txt",
      metricsIndex: txtIndex,
      targetValue: 11, // byte 1500 of 3000 = 50%
      textLength: 2800,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.anchor.payload.kind).toBe("txt");
    if (result.anchor.payload.kind === "txt") {
      expect(result.anchor.payload.startOffset).toBe(1400);
    }
    expect(result.percentage).toBe(50);
  });

  it("resolves PDF targets by page number and validates bounds", () => {
    const pdfIndex = buildBookMetricsIndex(
      [{ id: "pdf", byteLength: 15_000, wordCount: 0 }],
      undefined,
      { totalPages: 120 },
    );
    const ok = resolveJumpTarget({
      format: "pdf",
      metricsIndex: pdfIndex,
      targetValue: 61,
    });
    expect(ok.ok).toBe(true);
    if (ok.ok && ok.anchor.payload.kind === "pdf") {
      expect(ok.anchor.payload.page).toBe(61);
    }

    const tooHigh = resolveJumpTarget({
      format: "pdf",
      metricsIndex: pdfIndex,
      targetValue: 200,
    });
    expect(tooHigh.ok).toBe(false);

    const zero = resolveJumpTarget({
      format: "epub",
      metricsIndex: epubIndex,
      targetValue: 0,
    });
    expect(zero.ok).toBe(false);
  });
});

describe("JumpToLocationDialog SSR", () => {
  it("renders cleanly without crashing", () => {
    const html = renderToStaticMarkup(
      createElement(JumpToLocationDialog, {
        open: true,
        onOpenChange: vi.fn(),
        format: "epub",
        metricsIndex: buildBookMetricsIndex([
          { id: "s0", href: "ch1.xhtml", byteLength: 3000, wordCount: 500 },
        ]),
        currentLocation: 10,
        onJump: vi.fn(),
      }),
    );
    expect(html).toBeDefined();
  });
});
