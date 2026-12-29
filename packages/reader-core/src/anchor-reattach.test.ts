import { describe, expect, it } from "vitest";
import {
  pdfRectBoxToTuple,
  pdfRectTupleToBox,
  reattachAnchor,
  type NativeAnchorResolution,
} from "./anchor-reattach.js";
import type { NormalizedPdfRect, ReaderAnchor } from "./contracts.js";

describe("PDF rect helpers", () => {
  it("converts normalized [x1, y1, x2, y2] tuple to { x, y, width, height } box", () => {
    const tuple: NormalizedPdfRect = [0.1, 0.2, 0.6, 0.5];
    const box = pdfRectTupleToBox(tuple);
    expect(box.x).toBeCloseTo(0.1, 10);
    expect(box.y).toBeCloseTo(0.2, 10);
    expect(box.width).toBeCloseTo(0.5, 10);
    expect(box.height).toBeCloseTo(0.3, 10);
  });

  it("converts { x, y, width, height } box to [x1, y1, x2, y2] tuple", () => {
    const tuple = pdfRectBoxToTuple({ x: 0.25, y: 0.15, width: 0.4, height: 0.25 });
    expect(tuple[0]).toBeCloseTo(0.25, 10);
    expect(tuple[1]).toBeCloseTo(0.15, 10);
    expect(tuple[2]).toBeCloseTo(0.65, 10);
    expect(tuple[3]).toBeCloseTo(0.4, 10);
  });

  it("round-trips and clamps out-of-range coordinates into [0, 1]", () => {
    const clampedTuple = pdfRectBoxToTuple({ x: -0.2, y: 0.8, width: 0.5, height: 0.5 });
    expect(clampedTuple).toEqual([0, 0.8, 0.3, 1]);

    const box = pdfRectTupleToBox([0.7, 0.9, 0.2, 0.3]);
    expect(box.x).toBeCloseTo(0.2, 10);
    expect(box.y).toBeCloseTo(0.3, 10);
    expect(box.width).toBeCloseTo(0.5, 10);
    expect(box.height).toBeCloseTo(0.6, 10);
  });
});

describe("reattachAnchor — TXT", () => {
  const sampleText = "Alpha beta gamma delta epsilon zeta eta theta iota kappa.";

  it("resolves exact native TXT offsets with matching quote", () => {
    const start = sampleText.indexOf("gamma delta");
    const end = start + "gamma delta".length;
    const anchor: ReaderAnchor = {
      format: "txt",
      version: 1,
      payload: {
        kind: "txt",
        startOffset: start,
        endOffset: end,
        textQuote: { exact: "gamma delta", prefix: "Alpha beta ", suffix: " epsilon" },
      },
    };

    const result = reattachAnchor(anchor, { text: sampleText });
    expect(result.state).toBe("resolved");
    expect(result.confidence).toBe(1);
    expect(result.strategy).toBe("native");
    expect(result.resolvedRange).toMatchObject({
      startOffset: start,
      endOffset: end,
      matchedText: "gamma delta",
    });
  });

  it("reanchors drifted TXT offsets using unique quote", () => {
    const driftedText = `PREFACE: ${sampleText}`;
    const oldStart = sampleText.indexOf("gamma delta");
    const oldEnd = oldStart + "gamma delta".length;
    const expectedStart = driftedText.indexOf("gamma delta");
    const expectedEnd = expectedStart + "gamma delta".length;

    const anchor: ReaderAnchor = {
      format: "txt",
      version: 1,
      payload: {
        kind: "txt",
        startOffset: oldStart,
        endOffset: oldEnd,
        textQuote: { exact: "gamma delta" },
      },
    };

    const result = reattachAnchor(anchor, { text: driftedText });
    expect(result.state).toBe("reanchored");
    expect(result.confidence).toBeGreaterThanOrEqual(0.75);
    expect(result.strategy).toBe("text_quote");
    expect(result.resolvedRange).toMatchObject({
      startOffset: expectedStart,
      endOffset: expectedEnd,
      matchedText: "gamma delta",
    });
  });

  it("disambiguates repeated quote using prefix and suffix", () => {
    const repeatedText =
      "First section says: the quick brown fox. Second section says: the quick brown fox!";
    const secondStart = repeatedText.lastIndexOf("the quick brown fox");
    const secondEnd = secondStart + "the quick brown fox".length;

    const anchor: ReaderAnchor = {
      format: "txt",
      version: 1,
      payload: {
        kind: "txt",
        startOffset: 0,
        endOffset: 5,
        textQuote: {
          exact: "the quick brown fox",
          prefix: "Second section says: ",
          suffix: "!",
        },
      },
    };

    const result = reattachAnchor(anchor, { text: repeatedText });
    expect(result.state).toBe("reanchored");
    expect(result.strategy).toBe("text_quote");
    expect(result.confidence).toBeGreaterThanOrEqual(0.75);
    expect(result.resolvedRange).toMatchObject({
      startOffset: secondStart,
      endOffset: secondEnd,
      matchedText: "the quick brown fox",
    });
  });

  it("returns unresolved for repeated quote without disambiguating context", () => {
    const repeatedText = "Hello world. Again hello world. Once more hello world.";
    const anchor: ReaderAnchor = {
      format: "txt",
      version: 1,
      payload: {
        kind: "txt",
        startOffset: 0,
        endOffset: 3,
        textQuote: { exact: "hello world" },
      },
    };

    const result = reattachAnchor(anchor, { text: repeatedText });
    expect(result.state).toBe("unresolved");
    expect(result.strategy).toBe("none");
    expect(result.resolvedRange).toBeUndefined();
    expect(result.reason).toBe("ambiguous_quote");
  });

  it("returns unresolved when quoted text was deleted", () => {
    const anchor: ReaderAnchor = {
      format: "txt",
      version: 1,
      payload: {
        kind: "txt",
        startOffset: 0,
        endOffset: 10,
        textQuote: { exact: "vanished sentence" },
      },
    };

    const result = reattachAnchor(anchor, { text: sampleText });
    expect(result.state).toBe("unresolved");
    expect(result.confidence).toBe(0);
    expect(result.reason).toBe("quote_not_found");
  });

  it("returns unresolved when fingerprint mismatches and quote is missing", () => {
    const anchor: ReaderAnchor = {
      format: "txt",
      version: 1,
      payload: {
        kind: "txt",
        startOffset: 0,
        endOffset: 5,
        contentFingerprint: "aaaa",
      },
    };

    const result = reattachAnchor(anchor, {
      text: sampleText,
      contentFingerprint: "bbbb",
    });
    expect(result.state).toBe("unresolved");
    expect(result.reason).toBe("fingerprint_mismatch_without_quote");
  });

  it("reanchors via quote when fingerprint mismatches and text shifted", () => {
    const edited = `Intro line. ${sampleText}`;
    const anchor: ReaderAnchor = {
      format: "txt",
      version: 1,
      payload: {
        kind: "txt",
        startOffset: 0,
        endOffset: 5,
        contentFingerprint: "aaaa",
        textQuote: { exact: "epsilon zeta", prefix: "delta ", suffix: " eta" },
      },
    };

    const result = reattachAnchor(anchor, {
      text: edited,
      contentFingerprint: "bbbb",
    });
    expect(result.state).toBe("reanchored");
    expect(result.resolvedRange?.startOffset).toBe(edited.indexOf("epsilon zeta"));
  });

  it("returns unresolved when unique quote has conflicting prefix and suffix", () => {
    const anchor: ReaderAnchor = {
      format: "txt",
      version: 1,
      payload: {
        kind: "txt",
        startOffset: 0,
        endOffset: 5,
        textQuote: {
          exact: "gamma delta",
          prefix: "completely unrelated prior ",
          suffix: " totally different after",
        },
      },
    };

    const result = reattachAnchor(anchor, { text: sampleText });
    expect(result.state).toBe("unresolved");
    expect(result.reason).toBe("low_confidence");
  });
});

describe("reattachAnchor — HTML", () => {
  const htmlText = "Heading One. Paragraph with unique phrase inside body. Footer.";

  it("resolves exact native HTML anchor offsets", () => {
    const start = htmlText.indexOf("unique phrase");
    const end = start + "unique phrase".length;
    const anchor: ReaderAnchor = {
      format: "html",
      version: 1,
      payload: {
        kind: "html",
        startOffset: start,
        endOffset: end,
        cssSelector: "article > p:nth-child(2)",
        textQuote: { exact: "unique phrase", prefix: "with ", suffix: " inside" },
      },
    };

    const result = reattachAnchor(anchor, { text: htmlText });
    expect(result.state).toBe("resolved");
    expect(result.confidence).toBe(1);
    expect(result.resolvedRange?.cssSelector).toBe("article > p:nth-child(2)");
  });

  it("reanchors HTML anchor when selector fails via resolveNative and quote matches", () => {
    const anchor: ReaderAnchor = {
      format: "html",
      version: 1,
      payload: {
        kind: "html",
        startOffset: 0,
        endOffset: 4,
        cssSelector: "article > p.missing",
        textQuote: { exact: "unique phrase", prefix: "with ", suffix: " inside" },
      },
    };

    const result = reattachAnchor(anchor, {
      text: htmlText,
      resolveNative: (): NativeAnchorResolution | null => null,
    });
    expect(result.state).toBe("reanchored");
    expect(result.resolvedRange?.startOffset).toBe(htmlText.indexOf("unique phrase"));
  });
});

describe("reattachAnchor — EPUB", () => {
  const chapterText = "Call me Ishmael. Some years ago — never mind how long precisely.";

  it("resolves EPUB CFI via resolveNative when extracted text matches quote", () => {
    const anchor: ReaderAnchor = {
      format: "epub",
      version: 1,
      payload: {
        kind: "epub",
        cfi: "epubcfi(/6/4!/4/2/1:0)",
        href: "ch1.xhtml",
        progression: 0.05,
        textQuote: { exact: "Call me Ishmael", suffix: ". Some years" },
      },
    };

    const result = reattachAnchor(anchor, {
      text: chapterText,
      resolveNative: () => ({
        text: "Call me Ishmael",
        suffix: ". Some years",
        range: {
          cfi: "epubcfi(/6/4!/4/2/1:0)",
          href: "ch1.xhtml",
          progression: 0.05,
        },
      }),
    });

    expect(result.state).toBe("resolved");
    expect(result.confidence).toBe(1);
    expect(result.strategy).toBe("native");
    expect(result.resolvedRange?.cfi).toBe("epubcfi(/6/4!/4/2/1:0)");
  });

  it("falls back to textQuote when EPUB CFI resolves to wrong text", () => {
    const anchor: ReaderAnchor = {
      format: "epub",
      version: 1,
      payload: {
        kind: "epub",
        cfi: "epubcfi(/6/4!/4/2/1:20)",
        textQuote: { exact: "Call me Ishmael" },
      },
    };

    const result = reattachAnchor(anchor, {
      text: chapterText,
      resolveNative: () => ({
        text: "Some years ago",
        range: { cfi: "epubcfi(/6/4!/4/2/1:20)" },
      }),
    });

    expect(result.state).toBe("reanchored");
    expect(result.strategy).toBe("text_quote");
    expect(result.resolvedRange).toMatchObject({
      startOffset: 0,
      endOffset: "Call me Ishmael".length,
    });
  });

  it("returns unresolved when EPUB has no resolveNative and quote is absent", () => {
    const anchor: ReaderAnchor = {
      format: "epub",
      version: 1,
      payload: {
        kind: "epub",
        cfi: "epubcfi(/6/4!/4/2/1:0)",
      },
    };

    const result = reattachAnchor(anchor, { text: chapterText });
    expect(result.state).toBe("unresolved");
    expect(result.reason).toBe("missing_text_quote");
  });
});

describe("reattachAnchor — PDF", () => {
  const pageText = "Page 3 content: normalized coordinate geometry remains invariant under zoom.";

  it("resolves PDF page+rects via resolveNative when extracted text matches quote", () => {
    const rect: NormalizedPdfRect = [0.1, 0.2, 0.8, 0.25];
    const anchor: ReaderAnchor = {
      format: "pdf",
      version: 1,
      payload: {
        kind: "pdf",
        page: 3,
        rects: [rect],
        textQuote: { exact: "normalized coordinate geometry" },
      },
    };

    const result = reattachAnchor(anchor, {
      text: pageText,
      resolveNative: () => ({
        text: "normalized coordinate geometry",
        range: { page: 3, rects: [rect] },
      }),
    });

    expect(result.state).toBe("resolved");
    expect(result.confidence).toBe(1);
    expect(result.resolvedRange).toMatchObject({
      page: 3,
      rects: [rect],
    });
  });

  it("reanchors PDF highlight via textQuote when rects drift to different text", () => {
    const rect: NormalizedPdfRect = [0.1, 0.7, 0.5, 0.75];
    const anchor: ReaderAnchor = {
      format: "pdf",
      version: 1,
      payload: {
        kind: "pdf",
        page: 3,
        rects: [rect],
        textQuote: { exact: "invariant under zoom", prefix: "remains ", suffix: "." },
      },
    };

    const result = reattachAnchor(anchor, {
      text: pageText,
      resolveNative: () => ({
        text: "Page 3 content",
        range: { page: 3, rects: [rect] },
      }),
    });

    expect(result.state).toBe("reanchored");
    expect(result.strategy).toBe("text_quote");
    expect(result.resolvedRange?.startOffset).toBe(pageText.indexOf("invariant under zoom"));
  });

  it("resolves whitespace-normalized quote when PDF text extraction inserts line breaks", () => {
    const pdfExtracted = "normalized\n  coordinate\tgeometry remains invariant.";
    const anchor: ReaderAnchor = {
      format: "pdf",
      version: 1,
      payload: {
        kind: "pdf",
        page: 1,
        textQuote: { exact: "normalized coordinate geometry" },
      },
    };

    const result = reattachAnchor(anchor, { text: pdfExtracted });
    expect(result.state).toBe("reanchored");
    expect(result.resolvedRange?.startOffset).toBe(0);
    expect(result.resolvedRange?.endOffset).toBe("normalized\n  coordinate\tgeometry".length);
  });

  it("matches NFC-normalized text, smart quotes, and dashes without breaking original offsets", () => {
    const source = "Intro cafe\u0301 \u201Chello\u201D \u2014 world tail.";
    const anchor: ReaderAnchor = {
      format: "txt",
      version: 1,
      payload: {
        kind: "txt",
        startOffset: 0,
        endOffset: 5,
        textQuote: { exact: 'café "hello" - world' },
      },
    };

    const result = reattachAnchor(anchor, { text: source });
    expect(result.state).toBe("reanchored");
    expect(result.resolvedRange?.matchedText).toBe("cafe\u0301 \u201Chello\u201D \u2014 world");
    expect(result.resolvedRange?.startOffset).toBe(source.indexOf("cafe\u0301"));
    expect(result.resolvedRange?.endOffset).toBe(source.indexOf(" tail."));
  });

  it("handles repetitive long quotes without regex backtracking stalls", () => {
    const text = `${"word   ".repeat(600)}needle_end`;
    const quote = `${"word ".repeat(400)}needle_end`;
    const anchor: ReaderAnchor = {
      format: "txt",
      version: 1,
      payload: {
        kind: "txt",
        startOffset: 0,
        endOffset: 4,
        textQuote: { exact: quote },
      },
    };

    const start = performance.now();
    const result = reattachAnchor(anchor, { text });
    const elapsedMs = performance.now() - start;

    expect(result.state).toBe("reanchored");
    expect(elapsedMs).toBeLessThan(200);
  });
});
