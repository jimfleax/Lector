import type { ReaderAnchor as ContractReaderAnchor } from "@lector/contracts";
import { describe, expect, it } from "vitest";
import { fromContractAnchor, reattachAnchor, toContractAnchor } from "./anchor-adapters.js";

const FINGERPRINT = "a".repeat(64);
const QUOTE = {
  exact: "freedom is not worth having",
  prefix: "Gandhi said that ",
  suffix: " if it does not include",
};

describe("anchor-adapters", () => {
  describe("PDF rect conversion (x1,y1,x2,y2 <-> x,y,width,height)", () => {
    it("round-trips non-zero origin rects losslessly", () => {
      const tuple = [0.15, 0.25, 0.65, 0.75] as const;
      const contract = toContractAnchor({
        kind: "pdf",
        page: 7,
        rects: [tuple],
        textQuote: QUOTE,
        contentFingerprint: FINGERPRINT,
      });

      expect(contract).toEqual({
        kind: "pdf",
        page: 7,
        rects: [{ x: 0.15, y: 0.25, width: 0.5, height: 0.5 }],
        textQuote: QUOTE,
        contentFingerprint: FINGERPRINT,
      });

      const core = fromContractAnchor(contract);
      expect(core).toEqual({
        format: "pdf",
        version: 1,
        payload: {
          kind: "pdf",
          page: 7,
          rects: [[0.15, 0.25, 0.65, 0.75]],
          textQuote: QUOTE,
          contentFingerprint: FINGERPRINT,
        },
      });
    });

    it("clamps out-of-bounds and reversed PDF coordinates into [0, 1]", () => {
      const contract = toContractAnchor({
        kind: "pdf",
        page: 1,
        rects: [[0.8, 1.2, 0.2, -0.1]],
      });

      expect(contract).toEqual({
        kind: "pdf",
        page: 1,
        rects: [{ x: 0.2, y: 0, width: 0.6000000000000001, height: 1 }],
      });

      const core = fromContractAnchor({
        kind: "pdf",
        page: 1,
        rects: [{ x: 0.7, y: 0.8, width: 0.6, height: 0.5 }],
      });
      expect(core.payload).toEqual({
        kind: "pdf",
        page: 1,
        rects: [[0.7, 0.8, 1, 1]],
      });
    });
  });

  describe("TXT, HTML, and EPUB round-trip preservation", () => {
    it("preserves startOffset, endOffset, textQuote, and contentFingerprint for TXT", () => {
      const contract = toContractAnchor({
        kind: "txt",
        startOffset: 42,
        endOffset: 98,
        textQuote: QUOTE,
        contentFingerprint: FINGERPRINT,
      });

      expect(contract).toEqual({
        kind: "txt",
        offset: 42,
        startOffset: 42,
        endOffset: 98,
        textQuote: QUOTE,
        contentFingerprint: FINGERPRINT,
      });

      expect(fromContractAnchor(contract)).toEqual({
        format: "txt",
        version: 1,
        payload: {
          kind: "txt",
          startOffset: 42,
          endOffset: 98,
          textQuote: QUOTE,
          contentFingerprint: FINGERPRINT,
        },
      });
    });

    it("falls back to offset when legacy TXT contract anchor omits startOffset/endOffset", () => {
      const legacy: ContractReaderAnchor = { kind: "txt", offset: 120 };
      expect(fromContractAnchor(legacy)).toEqual({
        format: "txt",
        version: 1,
        payload: { kind: "txt", startOffset: 120, endOffset: 120 },
      });
    });

    it("preserves cssSelector/selector, startOffset, endOffset, textQuote, and contentFingerprint for HTML", () => {
      const contract = toContractAnchor({
        kind: "html",
        startOffset: 10,
        endOffset: 37,
        cssSelector: "article > p:nth-of-type(3)",
        textQuote: QUOTE,
        contentFingerprint: FINGERPRINT,
      });

      expect(contract).toEqual({
        kind: "html",
        selector: "article > p:nth-of-type(3)",
        startOffset: 10,
        endOffset: 37,
        textQuote: QUOTE,
        contentFingerprint: FINGERPRINT,
      });

      expect(fromContractAnchor(contract)).toEqual({
        format: "html",
        version: 1,
        payload: {
          kind: "html",
          startOffset: 10,
          endOffset: 37,
          cssSelector: "article > p:nth-of-type(3)",
          textQuote: QUOTE,
          contentFingerprint: FINGERPRINT,
        },
      });
    });

    it("preserves cfi, href, progression, cssSelector, textQuote, and contentFingerprint for EPUB", () => {
      const contract = toContractAnchor({
        kind: "epub",
        cfi: "epubcfi(/6/4[chap01]!/4/2/1:0)",
        href: "chap01.xhtml",
        progression: 0.42,
        cssSelector: "section > p",
        textQuote: QUOTE,
        contentFingerprint: FINGERPRINT,
      });

      expect(contract).toEqual({
        kind: "epub",
        cfi: "epubcfi(/6/4[chap01]!/4/2/1:0)",
        href: "chap01.xhtml",
        progression: 0.42,
        cssSelector: "section > p",
        textQuote: QUOTE,
        contentFingerprint: FINGERPRINT,
      });

      expect(fromContractAnchor(contract)).toEqual({
        format: "epub",
        version: 1,
        payload: {
          kind: "epub",
          cfi: "epubcfi(/6/4[chap01]!/4/2/1:0)",
          href: "chap01.xhtml",
          progression: 0.42,
          cssSelector: "section > p",
          textQuote: QUOTE,
          contentFingerprint: FINGERPRINT,
        },
      });
    });
  });

  describe("reattachAnchor wrapper", () => {
    it("accepts both contract anchors and core reader anchors", () => {
      const text =
        "Intro. Gandhi said that freedom is not worth having if it does not include more.";
      const startOffset = text.indexOf(QUOTE.exact);
      const endOffset = startOffset + QUOTE.exact.length;

      const contractAnchor: ContractReaderAnchor = {
        kind: "txt",
        offset: startOffset,
        startOffset,
        endOffset,
        textQuote: QUOTE,
        contentFingerprint: FINGERPRINT,
      };

      const fromContract = reattachAnchor(contractAnchor, {
        text,
        contentFingerprint: FINGERPRINT,
      });
      expect(fromContract.state).toBe("resolved");
      expect(fromContract.strategy).toBe("native");

      const coreAnchor = fromContractAnchor(contractAnchor);
      const fromCore = reattachAnchor(coreAnchor, {
        text: `Shift! ${text}`,
        contentFingerprint: FINGERPRINT,
      });
      expect(fromCore.state).toBe("reanchored");
      expect(fromCore.strategy).toBe("text_quote");
    });
  });
});
