import { describe, expect, it } from "vitest";
import {
  DEFAULT_BASELINE_WPM,
  DEFAULT_PAGE_LINGER_MS,
  KINDLE_BYTES_PER_LOCATION,
  MAX_PAGE_LINGER_MS,
  MIN_PAGE_LINGER_MS,
  buildBookMetricsIndex,
  calculateLocationFromByteOffset,
  calculateTotalLocations,
  computePageLingerTimeoutMs,
  computeUtf8ByteLength,
  computeUtf8ByteOffset,
  countWords,
  createReadingSpeedEstimator,
  estimateTimeRemainingMs,
  formatProgressMetric,
  formatTimeRemaining,
  getNextProgressMetric,
  locationToPosition,
  resolvePositionMetrics,
} from "./reading-metrics.js";

describe("Kindle location calculations", () => {
  it("uses the 150-byte Cloud Reader locationFromPosition formula (1-indexed)", () => {
    expect(KINDLE_BYTES_PER_LOCATION).toBe(150);
    // floor((bytes * 2) / 300) + 1
    expect(calculateLocationFromByteOffset(0)).toBe(1);
    expect(calculateLocationFromByteOffset(149)).toBe(1);
    expect(calculateLocationFromByteOffset(150)).toBe(2);
    expect(calculateLocationFromByteOffset(299)).toBe(2);
    expect(calculateLocationFromByteOffset(300)).toBe(3);
    expect(calculateLocationFromByteOffset(15_000)).toBe(101);
    expect(calculateLocationFromByteOffset(-50)).toBe(1);
    expect(calculateLocationFromByteOffset(Number.NaN)).toBe(1);
  });

  it("calculates total locations with a minimum of 1", () => {
    expect(calculateTotalLocations(0)).toBe(1);
    expect(calculateTotalLocations(149)).toBe(1);
    expect(calculateTotalLocations(150)).toBe(2);
    expect(calculateTotalLocations(45_000)).toBe(301);
  });

  it("computes UTF-8 byte lengths and offsets accurately for ASCII and multibyte text", () => {
    expect(computeUtf8ByteLength("")).toBe(0);
    expect(computeUtf8ByteLength("hello")).toBe(5);
    // "é" = 2 bytes, "—" = 3 bytes, "😀" = 4 bytes (2 UTF-16 code units)
    expect(computeUtf8ByteLength("café")).toBe(5);
    expect(computeUtf8ByteLength("a—b")).toBe(5);
    expect(computeUtf8ByteLength("a😀b")).toBe(6);

    const sample = "café — 😀 end";
    expect(computeUtf8ByteOffset(sample, 0)).toBe(0);
    expect(computeUtf8ByteOffset(sample, 4)).toBe(5); // "café"
    expect(computeUtf8ByteOffset(sample, 6)).toBe(9); // "café —"
    // "café" (4 chars, 5 bytes) + " " (1, 1) + "—" (1, 3) + " " (1, 1) + "😀" (2, 4) = 9 UTF-16 units, 14 bytes
    expect(computeUtf8ByteOffset(sample, 9)).toBe(14);
    expect(computeUtf8ByteOffset(sample, 10)).toBe(15); // includes trailing space
    expect(computeUtf8ByteOffset(sample, 999)).toBe(computeUtf8ByteLength(sample));
  });
});

describe("word counting and book metrics index", () => {
  it("counts words reliably across whitespace, punctuation, and dashes", () => {
    expect(countWords("")).toBe(0);
    expect(countWords("   \n\t  ")).toBe(0);
    expect(countWords("One two three.")).toBe(3);
    expect(countWords("Hello—world! It's 2026.")).toBe(4);
    expect(countWords("  Chapter\n\nI:\tThe   Beginning  ")).toBe(4);
  });

  it("maps section + local progression to exact location, byte offset, and chapter/book words remaining", () => {
    const index = buildBookMetricsIndex(
      [
        { id: "s0", href: "ch1a.xhtml", byteLength: 1500, wordCount: 200 },
        { id: "s1", href: "ch1b.xhtml", byteLength: 1500, wordCount: 300 },
        { id: "s2", href: "ch2.xhtml", byteLength: 3000, wordCount: 500 },
      ],
      [
        { id: "c1", label: "Chapter 1", startSectionIndex: 0 },
        { id: "c2", label: "Chapter 2", startSectionIndex: 2 },
      ],
    );

    expect(index.totalBytes).toBe(6000);
    expect(index.totalWords).toBe(1000);
    expect(index.totalLocations).toBe(41); // floor(6000 * 2 / 300) + 1

    // Start of book
    const start = resolvePositionMetrics(index, { sectionIndex: 0, localProgression: 0 });
    expect(start.location).toBe(1);
    expect(start.totalLocations).toBe(41);
    expect(start.chapterLabel).toBe("Chapter 1");
    expect(start.chapterWordsTotal).toBe(500);
    expect(start.chapterWordsRemaining).toBe(500);
    expect(start.bookWordsRemaining).toBe(1000);
    expect(start.byteProgression).toBe(0);

    // Halfway through s1 (second file inside Chapter 1)
    const midCh1 = resolvePositionMetrics(index, { sectionIndex: 1, localProgression: 0.5 });
    // bytes = 1500 + 750 = 2250 -> loc = floor(2250/150) + 1 = 16
    expect(midCh1.byteOffset).toBe(2250);
    expect(midCh1.location).toBe(16);
    expect(midCh1.chapterLabel).toBe("Chapter 1");
    expect(midCh1.chapterWordsTotal).toBe(500);
    expect(midCh1.chapterWordsRemaining).toBe(150); // half of 300 left in s1
    expect(midCh1.bookWordsRemaining).toBe(650); // 150 + 500 in ch2
    expect(midCh1.byteProgression).toBeCloseTo(0.375, 5);

    // End of book clamps cleanly to totalLocations and 0 words remaining
    const end = resolvePositionMetrics(index, { sectionIndex: 2, localProgression: 1 });
    expect(end.location).toBe(41);
    expect(end.chapterLabel).toBe("Chapter 2");
    expect(end.chapterWordsRemaining).toBe(0);
    expect(end.bookWordsRemaining).toBe(0);
    expect(end.byteProgression).toBe(1);
  });

  it("converts a target Kindle location back to section index and local progression", () => {
    const index = buildBookMetricsIndex([
      { id: "s0", href: "ch1.xhtml", byteLength: 1500, wordCount: 250 },
      { id: "s1", href: "ch2.xhtml", byteLength: 3000, wordCount: 500 },
    ]);

    // Loc 1 -> byte 0 -> section 0, local 0
    expect(locationToPosition(index, 1)).toEqual({
      sectionIndex: 0,
      localProgression: 0,
      globalProgression: 0,
    });

    // Loc 21 -> byte (21 - 1) * 150 = 3000 out of 4500 -> section 1, local 0.5, global 2/3
    const loc21 = locationToPosition(index, 21);
    expect(loc21.sectionIndex).toBe(1);
    expect(loc21.localProgression).toBeCloseTo(0.5, 5);
    expect(loc21.globalProgression).toBeCloseTo(3000 / 4500, 5);

    // Out-of-bounds locations clamp cleanly
    const over = locationToPosition(index, 9999);
    expect(over.sectionIndex).toBe(1);
    expect(over.localProgression).toBe(1);
    expect(over.globalProgression).toBe(1);
  });
});

describe("ReadingSpeedEstimator", () => {
  it("starts in learning mode with the Brysbaert 238 WPM default baseline", () => {
    const estimator = createReadingSpeedEstimator();
    const state = estimator.getState();
    expect(DEFAULT_BASELINE_WPM).toBe(238);
    expect(state.status).toBe("learning");
    expect(state.effectiveWpm).toBe(238);
    expect(state.sampleCount).toBe(0);
  });

  it("accepts sequential reading intervals and calibrates to the reader's true WPM", () => {
    const estimator = createReadingSpeedEstimator();
    // 6 sequential page turns of 300 words each taking 60 seconds = 300 WPM
    let t = 1_000;
    let words = 0;
    estimator.recordPosition({ timestampMs: t, wordOffset: words, sectionIndex: 0 });
    for (let i = 0; i < 6; i += 1) {
      t += 60_000;
      words += 300;
      estimator.recordPosition({ timestampMs: t, wordOffset: words, sectionIndex: 0 });
    }

    const state = estimator.getState();
    expect(state.sampleCount).toBe(6);
    expect(state.status).toBe("calibrated");
    expect(state.effectiveWpm).toBeGreaterThanOrEqual(270);
    expect(state.effectiveWpm).toBeLessThanOrEqual(310);
  });

  it("rejects idle pauses, accidental fast flips, huge jumps, and statistical outliers", () => {
    const estimator = createReadingSpeedEstimator();
    let t = 0;
    let words = 0;
    estimator.recordPosition({ timestampMs: t, wordOffset: words, sectionIndex: 0 });

    // 6 steady turns at 250 WPM (250 words / 60s)
    for (let i = 0; i < 6; i += 1) {
      t += 60_000;
      words += 250;
      estimator.recordPosition({ timestampMs: t, wordOffset: words, sectionIndex: 0 });
    }
    const calibrated = estimator.getState();
    expect(calibrated.sampleCount).toBe(6);

    // Distraction / coffee break: 10 minutes on one page
    t += 600_000;
    words += 250;
    estimator.recordPosition({ timestampMs: t, wordOffset: words, sectionIndex: 0 });

    // Accidental rapid flip: 1 second
    t += 1_000;
    words += 250;
    estimator.recordPosition({ timestampMs: t, wordOffset: words, sectionIndex: 0 });

    // Chapter jump: +5000 words in 30 seconds
    t += 30_000;
    words += 5_000;
    estimator.recordPosition({ timestampMs: t, wordOffset: words, sectionIndex: 2 });

    // Statistical outlier: 700 WPM sudden skim (well above 250 WPM baseline)
    t += 20_000;
    words += 233;
    estimator.recordPosition({ timestampMs: t, wordOffset: words, sectionIndex: 2 });

    // Backward turn
    t += 30_000;
    words -= 250;
    estimator.recordPosition({ timestampMs: t, wordOffset: words, sectionIndex: 2 });

    const afterNoise = estimator.getState();
    expect(afterNoise.sampleCount).toBe(6);
    expect(afterNoise.effectiveWpm).toBe(calibrated.effectiveWpm);
  });

  it("ignores transitions immediately after notifyJump, notifyReflow, or pause", () => {
    const estimator = createReadingSpeedEstimator();
    estimator.recordPosition({ timestampMs: 0, wordOffset: 0, sectionIndex: 0 });
    estimator.notifyJump();
    estimator.recordPosition({ timestampMs: 30_000, wordOffset: 500, sectionIndex: 1 });
    expect(estimator.getState().sampleCount).toBe(0);

    estimator.notifyReflow();
    estimator.recordPosition({ timestampMs: 60_000, wordOffset: 750, sectionIndex: 1 });
    expect(estimator.getState().sampleCount).toBe(0);

    estimator.pause();
    estimator.recordPosition({ timestampMs: 90_000, wordOffset: 1000, sectionIndex: 1 });
    expect(estimator.getState().sampleCount).toBe(0);

    // Next normal transition after re-anchoring counts
    estimator.recordPosition({ timestampMs: 150_000, wordOffset: 1250, sectionIndex: 1 });
    expect(estimator.getState().sampleCount).toBe(1);
  });

  it("seeds from global baseline, supports snapshot round-trip, and resets cleanly", () => {
    const estimator = createReadingSpeedEstimator({ globalBaselineWpm: 300 });
    expect(estimator.getState().status).toBe("estimating");
    expect(estimator.getState().effectiveWpm).toBe(300);

    estimator.recordPosition({ timestampMs: 0, wordOffset: 0, sectionIndex: 0 });
    estimator.recordPosition({ timestampMs: 60_000, wordOffset: 280, sectionIndex: 0 });
    estimator.recordPosition({ timestampMs: 120_000, wordOffset: 280 + 280, sectionIndex: 0 });

    const snapshot = estimator.toSnapshot();
    const restored = createReadingSpeedEstimator({ snapshot });
    expect(restored.getState().sampleCount).toBe(snapshot.sampleCount);
    expect(restored.getState().effectiveWpm).toBe(estimator.getState().effectiveWpm);

    restored.reset();
    expect(restored.getState().sampleCount).toBe(0);
    expect(restored.getState().status).toBe("estimating");
    expect(restored.getState().effectiveWpm).toBe(300);
  });

  it("computes evidence-based adaptive page linger timeouts clamped to [120s, 240s]", () => {
    expect(DEFAULT_PAGE_LINGER_MS).toBe(120_000);
    expect(MIN_PAGE_LINGER_MS).toBe(120_000);
    expect(MAX_PAGE_LINGER_MS).toBe(240_000);

    // No inputs -> 120s KOReader default
    expect(computePageLingerTimeoutMs()).toBe(120_000);
    // Standard 275-word novel page at 238 WPM -> ~69.3s * 2.5 = ~173s
    expect(computePageLingerTimeoutMs({ wordsPerPage: 275, wpm: 238 })).toBeCloseTo(173_319, -2);
    // Very short page clamps up to 120s floor
    expect(computePageLingerTimeoutMs({ wordsPerPage: 80, wpm: 300 })).toBe(120_000);
    // Dense academic page clamps down to 240s ceiling
    expect(computePageLingerTimeoutMs({ wordsPerPage: 800, wpm: 150 })).toBe(240_000);
  });

  it("rejects lingering intervals that exceed the adaptive timeout for that page", () => {
    const estimator = createReadingSpeedEstimator({ globalBaselineWpm: 250 });
    estimator.recordPosition({ timestampMs: 0, wordOffset: 0, sectionIndex: 0 });
    // 250 words at 250 WPM expects 60s -> adaptive timeout = 150s
    // Lingering 180s (3 min) must be rejected as distraction even though < 240s
    const lingered = estimator.recordPosition({
      timestampMs: 180_000,
      wordOffset: 250,
      sectionIndex: 0,
    });
    expect(lingered.accepted).toBe(false);
    expect(lingered.reason).toBe("idle-timeout");
  });
});

describe("time formatting and progress metric presentation", () => {
  it("estimates and formats remaining time cleanly", () => {
    expect(estimateTimeRemainingMs(0, 250)).toBe(0);
    expect(estimateTimeRemainingMs(250, 250)).toBe(60_000);
    expect(estimateTimeRemainingMs(500, 250)).toBe(120_000);

    expect(formatTimeRemaining(0)).toBe("< 1 min");
    expect(formatTimeRemaining(30_000)).toBe("< 1 min");
    expect(formatTimeRemaining(60_000)).toBe("1 min");
    expect(formatTimeRemaining(14 * 60_000)).toBe("14 min");
    expect(formatTimeRemaining(60 * 60_000)).toBe("1 hr");
    expect(formatTimeRemaining(134 * 60_000)).toBe("2 hr 14 min");

    expect(formatTimeRemaining(14 * 60_000, "compact")).toBe("14m");
    expect(formatTimeRemaining(134 * 60_000, "compact")).toBe("2h 14m");
    expect(formatTimeRemaining(60 * 60_000, "compact")).toBe("1h");
    expect(formatTimeRemaining(25_000, "compact")).toBe("<1m");
  });

  it("formats each preferred progress metric with graceful fallbacks", () => {
    const baseData = {
      progress: 0.426,
      location: 1240,
      totalLocations: 3420,
      chapterWordsRemaining: 3000,
      bookWordsRemaining: 45_000,
      wpm: 250,
      speedStatus: "calibrated" as const,
      page: 42,
      totalPages: 180,
    };

    expect(formatProgressMetric("percentage", baseData).label).toBe("43%");
    expect(formatProgressMetric("location", baseData).label).toBe("Loc 1,240 of 3,420");
    expect(formatProgressMetric("time-left-in-chapter", baseData).label).toBe(
      "12 min left in chapter",
    );
    expect(formatProgressMetric("time-left-in-book", baseData).label).toBe("3 hr left in book");
    expect(formatProgressMetric("page", baseData).label).toBe("Page 42 of 180");

    // Learning state shows tilde approximation indicator in subtitle/label
    const learning = formatProgressMetric("time-left-in-chapter", {
      ...baseData,
      speedStatus: "learning",
    });
    expect(learning.label).toBe("~12 min left in chapter");
    expect(learning.detail).toContain("Learning speed");

    // Missing page falls back to percentage cleanly
    expect(
      formatProgressMetric("page", { ...baseData, page: undefined, totalPages: undefined }).label,
    ).toBe("43%");
    // Missing words falls back to percentage cleanly
    expect(
      formatProgressMetric("time-left-in-chapter", {
        ...baseData,
        chapterWordsRemaining: undefined,
      }).label,
    ).toBe("43%");
  });

  it("cycles through available preferred metrics in order", () => {
    const available = [
      "percentage",
      "location",
      "time-left-in-chapter",
      "time-left-in-book",
    ] as const;
    expect(getNextProgressMetric("percentage", available)).toBe("location");
    expect(getNextProgressMetric("location", available)).toBe("time-left-in-chapter");
    expect(getNextProgressMetric("time-left-in-chapter", available)).toBe("time-left-in-book");
    expect(getNextProgressMetric("time-left-in-book", available)).toBe("percentage");
    expect(getNextProgressMetric("page", available)).toBe("percentage");
  });
});
