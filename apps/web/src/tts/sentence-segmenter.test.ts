import { describe, expect, it } from "vitest";
import {
  pickPreferredVoice,
  resolveWordRangeAtOffset,
  segmentTextIntoSentences,
} from "./sentence-segmenter.js";
import type { TtsVoice } from "./types.js";

describe("segmentTextIntoSentences", () => {
  it("splits normal sentences while preserving abbreviations, decimals, and quotes", () => {
    const text =
      'Dr. Patel measured 3.14 seconds before saying, "Wait!" Then Mr. Rao nodded e.g. slowly.';
    const segments = segmentTextIntoSentences(text);

    expect(segments.map((s) => s.text)).toEqual([
      'Dr. Patel measured 3.14 seconds before saying, "Wait!"',
      "Then Mr. Rao nodded e.g. slowly.",
    ]);
    for (const seg of segments) {
      expect(text.slice(seg.start, seg.end)).toBe(seg.text);
    }
  });

  it("splits paragraph breaks and ultra-long sentences with exact offsets", () => {
    const longClause =
      "Beneath the lantern-lit courtyard, the wind moved quietly across old stone tiles, carrying rain, jasmine, cedar smoke, and distant bells while the traveler lingered beside the arched doorway thinking of home";
    const text = `${longClause}.\n\nNext paragraph.`;
    const segments = segmentTextIntoSentences(text, 90);

    expect(segments.length).toBeGreaterThanOrEqual(3);
    for (const seg of segments) {
      expect(text.slice(seg.start, seg.end)).toBe(seg.text);
    }
    expect(segments.at(-1)?.text).toBe("Next paragraph.");
  });

  it("returns empty array for blank text", () => {
    expect(segmentTextIntoSentences("   \n\n  ")).toEqual([]);
  });
});

describe("resolveWordRangeAtOffset", () => {
  it("uses charLength when provided and falls back to whitespace scanning otherwise", () => {
    const text = "Hello, ephemeral world!";
    expect(resolveWordRangeAtOffset(text, 7, 9)).toEqual({ start: 7, end: 16 });
    expect(text.slice(7, 16)).toBe("ephemeral");

    const scanned = resolveWordRangeAtOffset(text, 7);
    expect(scanned).toEqual({ start: 7, end: 16 });
    expect(text.slice(scanned!.start, scanned!.end)).toBe("ephemeral");
  });
});

describe("pickPreferredVoice", () => {
  const voices: TtsVoice[] = [
    {
      id: "remote-fr",
      name: "Cloud FR",
      lang: "fr-FR",
      localService: false,
      providerId: "web-speech",
    },
    {
      id: "local-de",
      name: "Local DE",
      lang: "de-DE",
      localService: true,
      providerId: "web-speech",
    },
    {
      id: "remote-en",
      name: "Cloud EN",
      lang: "en-US",
      localService: false,
      providerId: "web-speech",
    },
    {
      id: "local-en-gb",
      name: "Daniel",
      lang: "en-GB",
      localService: true,
      providerId: "web-speech",
    },
    {
      id: "local-en-us",
      name: "Samantha",
      lang: "en-US",
      localService: true,
      providerId: "web-speech",
    },
  ];

  it("follows exact id -> local exact lang -> local subtag -> remote -> local fallback", () => {
    expect(pickPreferredVoice(voices, "remote-fr", "en-US")?.id).toBe("remote-fr");
    expect(pickPreferredVoice(voices, undefined, "en-US")?.id).toBe("local-en-us");
    expect(pickPreferredVoice(voices, undefined, "en-AU")?.id).toBe("local-en-gb");
    expect(pickPreferredVoice(voices, undefined, "fr-FR")?.id).toBe("remote-fr");
    expect(pickPreferredVoice(voices, undefined, "ja-JP")?.id).toBe("local-de");
    expect(pickPreferredVoice([], undefined, "en-US")).toBeNull();
  });
});
