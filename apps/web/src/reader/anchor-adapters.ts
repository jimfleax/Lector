import type { ReaderAnchor as ContractReaderAnchor } from "@lector/contracts";
import {
  type AnchorReattachOptions,
  type AnchorReattachResult,
  type AnchorSnapshot,
  type ReaderAnchor,
  type ReaderAnchorPayload,
  reattachAnchor as coreReattachAnchor,
  pdfRectBoxToTuple,
  pdfRectTupleToBox,
} from "@lector/reader-core";

/**
 * Losslessly converts a `@lector/reader-core` anchor payload into a strict
 * `@lector/contracts` wire anchor.
 *
 * PDF rectangles convert from corner tuples `[x1, y1, x2, y2]` to clamped
 * `{ x, y, width, height }` boxes via `pdfRectTupleToBox`.
 */
export function toContractAnchor(payload: ReaderAnchorPayload): ContractReaderAnchor {
  switch (payload.kind) {
    case "epub":
      return {
        kind: "epub",
        ...(payload.cfi !== undefined ? { cfi: payload.cfi } : {}),
        ...(payload.href !== undefined ? { href: payload.href } : {}),
        ...(payload.progression !== undefined ? { progression: payload.progression } : {}),
        ...(payload.cssSelector !== undefined ? { cssSelector: payload.cssSelector } : {}),
        ...(payload.textQuote !== undefined ? { textQuote: payload.textQuote } : {}),
        ...(payload.contentFingerprint !== undefined
          ? { contentFingerprint: payload.contentFingerprint }
          : {}),
      };
    case "pdf":
      return {
        kind: "pdf",
        page: payload.page,
        ...(payload.rects !== undefined ? { rects: payload.rects.map(pdfRectTupleToBox) } : {}),
        ...(payload.textQuote !== undefined ? { textQuote: payload.textQuote } : {}),
        ...(payload.contentFingerprint !== undefined
          ? { contentFingerprint: payload.contentFingerprint }
          : {}),
      };
    case "txt":
      return {
        kind: "txt",
        offset: payload.startOffset,
        startOffset: payload.startOffset,
        endOffset: payload.endOffset,
        ...(payload.textQuote !== undefined ? { textQuote: payload.textQuote } : {}),
        ...(payload.contentFingerprint !== undefined
          ? { contentFingerprint: payload.contentFingerprint }
          : {}),
      };
    case "html":
      return {
        kind: "html",
        selector: payload.cssSelector ?? `offset:${payload.startOffset}`,
        startOffset: payload.startOffset,
        endOffset: payload.endOffset,
        ...(payload.textQuote !== undefined ? { textQuote: payload.textQuote } : {}),
        ...(payload.contentFingerprint !== undefined
          ? { contentFingerprint: payload.contentFingerprint }
          : {}),
      };
  }
}

/**
 * Losslessly converts a `@lector/contracts` wire anchor into a
 * `@lector/reader-core` typed anchor.
 *
 * PDF rectangles convert from `{ x, y, width, height }` boxes to clamped
 * corner tuples `[x1, y1, x2, y2]` via `pdfRectBoxToTuple`.
 */
export function fromContractAnchor(anchor: ContractReaderAnchor): ReaderAnchor {
  switch (anchor.kind) {
    case "epub":
      return {
        format: "epub",
        version: 1,
        payload: {
          kind: "epub",
          ...(anchor.cfi !== undefined ? { cfi: anchor.cfi } : {}),
          ...(anchor.href !== undefined ? { href: anchor.href } : {}),
          ...(anchor.progression !== undefined ? { progression: anchor.progression } : {}),
          ...(anchor.cssSelector !== undefined ? { cssSelector: anchor.cssSelector } : {}),
          ...(anchor.textQuote !== undefined ? { textQuote: anchor.textQuote } : {}),
          ...(anchor.contentFingerprint !== undefined
            ? { contentFingerprint: anchor.contentFingerprint }
            : {}),
        },
      };
    case "pdf":
      return {
        format: "pdf",
        version: 1,
        payload: {
          kind: "pdf",
          page: anchor.page,
          ...(anchor.rects !== undefined ? { rects: anchor.rects.map(pdfRectBoxToTuple) } : {}),
          ...(anchor.textQuote !== undefined ? { textQuote: anchor.textQuote } : {}),
          ...(anchor.contentFingerprint !== undefined
            ? { contentFingerprint: anchor.contentFingerprint }
            : {}),
        },
      };
    case "txt": {
      const startOffset = anchor.startOffset ?? anchor.offset;
      const endOffset = anchor.endOffset ?? startOffset;
      return {
        format: "txt",
        version: 1,
        payload: {
          kind: "txt",
          startOffset,
          endOffset,
          ...(anchor.textQuote !== undefined ? { textQuote: anchor.textQuote } : {}),
          ...(anchor.contentFingerprint !== undefined
            ? { contentFingerprint: anchor.contentFingerprint }
            : {}),
        },
      };
    }
    case "html": {
      const offsetMatch = /^offset:(\d+)$/.exec(anchor.selector);
      const fallbackOffset = offsetMatch ? Number(offsetMatch[1]) : 0;
      const startOffset = anchor.startOffset ?? fallbackOffset;
      const endOffset = anchor.endOffset ?? startOffset;
      return {
        format: "html",
        version: 1,
        payload: {
          kind: "html",
          startOffset,
          endOffset,
          cssSelector: anchor.selector,
          ...(anchor.textQuote !== undefined ? { textQuote: anchor.textQuote } : {}),
          ...(anchor.contentFingerprint !== undefined
            ? { contentFingerprint: anchor.contentFingerprint }
            : {}),
        },
      };
    }
  }
}

/**
 * Convenience wrapper around `@lector/reader-core`'s `reattachAnchor` that
 * accepts either a core `ReaderAnchor` or a wire `ContractReaderAnchor`.
 */
export function reattachAnchor(
  anchor: ReaderAnchor | ContractReaderAnchor,
  snapshot: AnchorSnapshot,
  options?: AnchorReattachOptions,
): AnchorReattachResult {
  const coreAnchor = "payload" in anchor ? anchor : fromContractAnchor(anchor);
  return coreReattachAnchor(coreAnchor, snapshot, options);
}
