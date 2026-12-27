import { describe, expect, it } from "vitest";
import {
  ActivityStatsSummarySchema,
  AnchorStateSchema,
  AnnotationEnvelopeSchema,
  AnnotationListEnvelopeSchema,
  AnnotationListQuerySchema,
  AnnotationLocationSchema,
  AnnotationRecordSchema,
  AnnotationTypeSchema,
  CreateAnnotationRequestSchema,
  CreateVocabularyRequestSchema,
  DailyActivityBucketSchema,
  EpubAnchorSchema,
  GoalProgressItemSchema,
  GoalProgressSchema,
  HighlightColorSchema,
  HtmlAnchorSchema,
  NormalizedAnnotationLocationSchema,
  PdfAnchorSchema,
  ReaderAnchorSchema,
  ReadingActivityEnvelopeSchema,
  ReadingActivityQuerySchema,
  ReadingEstimationMethodSchema,
  ReadingGoalEnvelopeSchema,
  ReadingGoalSchema,
  ReadingSessionEnvelopeSchema,
  ReadingSessionSchema,
  ReadingSessionSourceSchema,
  StartReadingSessionRequestSchema,
  TombstoneDeleteDataSchema,
  TombstoneDeleteEnvelopeSchema,
  TxtAnchorSchema,
  UpdateAnnotationRequestSchema,
  UpdateReadingSessionRequestSchema,
  UpdateVocabularyRequestSchema,
  UpsertReadingGoalRequestSchema,
  VocabReviewStatusSchema,
  VocabularyEntrySchema,
  VocabularyEnvelopeSchema,
  VocabularyListEnvelopeSchema,
  VocabularyListQuerySchema,
} from "./index.js";

const REQUEST_ID = "550e8400-e293-41d4-a716-446655440000";
const BOOK_ID = "660e8400-e293-41d4-a716-446655440001";
const ANNOTATION_ID = "770e8400-e293-41d4-a716-446655440002";
const VOCAB_ID = "880e8400-e293-41d4-a716-446655440003";
const SESSION_ID = "990e8400-e293-41d4-a716-446655440004";
const OWNER_ID = "aa0e8400-e293-41d4-a716-446655440005";
const TIMESTAMP = "2026-12-27T10:00:00.000Z";
const SHA256_HEX = "a1b2c3d4".repeat(8);

function makeValidAnnotation() {
  return {
    publicId: ANNOTATION_ID,
    bookId: BOOK_ID,
    type: "highlight" as const,
    selectedText: "To read is to voyage through time.",
    note: "Key quote",
    location: {
      kind: "epub" as const,
      cfi: "epubcfi(/6/4[chap01]!/4/2/1:0)",
      contentFingerprint: SHA256_HEX,
      textQuote: {
        exact: "To read is to voyage through time.",
        prefix: "She wrote: ",
        suffix: " And so it began.",
      },
    },
    color: "yellow" as const,
    anchorState: "resolved" as const,
    anchorConfidence: 1,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    deletedAt: null,
    revision: 1,
    schemaVersion: 1,
  };
}

function makeValidVocabEntry() {
  return {
    publicId: VOCAB_ID,
    bookId: BOOK_ID,
    term: "Ephemeral",
    normalizedTerm: "ephemeral",
    language: "en",
    context: "The ephemeral beauty of morning mist.",
    note: "Lasting for a very short time.",
    sourceAnnotationId: ANNOTATION_ID,
    reviewStatus: "new" as const,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    deletedAt: null,
    revision: 1,
    schemaVersion: 1,
  };
}

function makeValidSession() {
  return {
    publicId: SESSION_ID,
    bookId: BOOK_ID,
    deviceId: "web-chrome-1",
    startedAt: "2026-12-27T09:00:00.000Z",
    endedAt: "2026-12-27T09:20:00.000Z",
    durationMs: 1_200_000,
    activeEventCount: 15,
    idleCapSeconds: 120,
    estimationMethod: "active_events_capped_idle_v1" as const,
    startProgress: 0.1,
    endProgress: 0.25,
    pagesRead: 12,
    source: "web" as const,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    schemaVersion: 1,
  };
}

describe("Phase 2 progress anchor backward compatibility & extensions", () => {
  it("accepts legacy Phase 2 epub, pdf, txt, and html anchors without new fields", () => {
    expect(EpubAnchorSchema.parse({ kind: "epub", cfi: "epubcfi(/6/2)" })).toEqual({
      kind: "epub",
      cfi: "epubcfi(/6/2)",
    });
    expect(
      PdfAnchorSchema.parse({
        kind: "pdf",
        page: 3,
        rects: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.05 }],
      }),
    ).toBeTruthy();
    expect(TxtAnchorSchema.parse({ kind: "txt", offset: 42 })).toEqual({
      kind: "txt",
      offset: 42,
    });
    expect(HtmlAnchorSchema.parse({ kind: "html", selector: "#ch1 > p:nth-child(2)" })).toEqual({
      kind: "html",
      selector: "#ch1 > p:nth-child(2)",
    });
  });

  it("accepts optional startOffset, endOffset, and contentFingerprint on anchors", () => {
    const txt = TxtAnchorSchema.parse({
      kind: "txt",
      offset: 10,
      startOffset: 10,
      endOffset: 25,
      contentFingerprint: SHA256_HEX,
    });
    expect(txt.endOffset).toBe(25);
    expect(txt.contentFingerprint).toBe(SHA256_HEX);

    const html = HtmlAnchorSchema.parse({
      kind: "html",
      selector: "article p",
      startOffset: 0,
      endOffset: 0,
      contentFingerprint: SHA256_HEX,
    });
    expect(html.startOffset).toBe(0);

    expect(
      ReaderAnchorSchema.safeParse({
        kind: "epub",
        progression: 0.5,
        contentFingerprint: SHA256_HEX,
      }).success,
    ).toBe(true);
    expect(
      PdfAnchorSchema.safeParse({
        kind: "pdf",
        page: 1,
        contentFingerprint: SHA256_HEX,
      }).success,
    ).toBe(true);
  });

  it("rejects endOffset < startOffset on txt and html anchors", () => {
    expect(
      TxtAnchorSchema.safeParse({
        kind: "txt",
        offset: 10,
        startOffset: 20,
        endOffset: 10,
      }).success,
    ).toBe(false);

    expect(
      HtmlAnchorSchema.safeParse({
        kind: "html",
        selector: "p",
        startOffset: 50,
        endOffset: 49,
      }).success,
    ).toBe(false);
  });

  it("rejects invalid contentFingerprint digests", () => {
    expect(
      EpubAnchorSchema.safeParse({ kind: "epub", contentFingerprint: "not-a-sha256" }).success,
    ).toBe(false);
    expect(
      TxtAnchorSchema.safeParse({
        kind: "txt",
        offset: 0,
        contentFingerprint: "z".repeat(64),
      }).success,
    ).toBe(false);
  });
});

describe("Annotation contracts", () => {
  it("matches domain enums verbatim", () => {
    expect(AnnotationTypeSchema.options).toEqual(["highlight", "note", "bookmark"]);
    expect(HighlightColorSchema.options).toEqual([
      "yellow",
      "green",
      "blue",
      "pink",
      "purple",
      "none",
    ]);
    expect(AnchorStateSchema.options).toEqual(["resolved", "reanchored", "unresolved"]);
  });

  it("rejects hex colors and arbitrary CSS color strings", () => {
    expect(HighlightColorSchema.safeParse("#ffff00").success).toBe(false);
    expect(HighlightColorSchema.safeParse("rgb(255,255,0)").success).toBe(false);
    expect(HighlightColorSchema.safeParse("red").success).toBe(false);
  });

  it("accepts normalized annotation location alongside epub, pdf, txt, html", () => {
    const normalized = NormalizedAnnotationLocationSchema.parse({
      kind: "normalized",
      blockId: "blk-01",
      startOffset: 5,
      endOffset: 18,
      textQuote: { exact: "hello world" },
      contentFingerprint: SHA256_HEX,
    });
    expect(normalized.kind).toBe("normalized");
    expect(AnnotationLocationSchema.safeParse(normalized).success).toBe(true);

    expect(
      NormalizedAnnotationLocationSchema.safeParse({
        kind: "normalized",
        blockId: "blk-01",
        startOffset: 18,
        endOffset: 5,
      }).success,
    ).toBe(false);
  });

  it("validates AnnotationRecord and envelopes", () => {
    const record = makeValidAnnotation();
    expect(AnnotationRecordSchema.parse(record)).toEqual(record);
    expect(
      AnnotationEnvelopeSchema.safeParse({
        data: record,
        meta: { requestId: REQUEST_ID },
      }).success,
    ).toBe(true);
    expect(
      AnnotationListEnvelopeSchema.safeParse({
        data: [record],
        meta: { requestId: REQUEST_ID, nextCursor: null },
      }).success,
    ).toBe(true);
  });

  it("rejects ownerId, _id, and unknown fields on CreateAnnotationRequest", () => {
    const valid = {
      bookId: BOOK_ID,
      type: "highlight" as const,
      location: { kind: "pdf" as const, page: 2 },
      selectedText: "Some highlighted text",
      color: "green" as const,
    };
    expect(CreateAnnotationRequestSchema.parse(valid)).toEqual(valid);

    expect(CreateAnnotationRequestSchema.safeParse({ ...valid, ownerId: OWNER_ID }).success).toBe(
      false,
    );
    expect(CreateAnnotationRequestSchema.safeParse({ ...valid, _id: "mongo-id" }).success).toBe(
      false,
    );
    expect(CreateAnnotationRequestSchema.safeParse({ ...valid, extra: true }).success).toBe(false);
  });

  it("rejects oversized selectedText and note", () => {
    expect(
      CreateAnnotationRequestSchema.safeParse({
        bookId: BOOK_ID,
        type: "highlight",
        location: { kind: "txt", offset: 0 },
        selectedText: "a".repeat(2001),
      }).success,
    ).toBe(false);

    expect(
      CreateAnnotationRequestSchema.safeParse({
        bookId: BOOK_ID,
        type: "note",
        location: { kind: "txt", offset: 0 },
        note: "n".repeat(10001),
      }).success,
    ).toBe(false);
  });

  it("validates UpdateAnnotationRequest with optional baseRevision and strictness", () => {
    expect(
      UpdateAnnotationRequestSchema.parse({
        note: "Updated note",
        color: "purple",
        anchorState: "reanchored",
        anchorConfidence: 0.85,
        baseRevision: 1,
      }),
    ).toBeTruthy();

    expect(
      UpdateAnnotationRequestSchema.safeParse({ ownerId: OWNER_ID, note: "hijack" }).success,
    ).toBe(false);
    expect(UpdateAnnotationRequestSchema.safeParse({ color: "#ff00ff" }).success).toBe(false);
  });

  it("validates AnnotationListQuery coercion and defaults", () => {
    const parsed = AnnotationListQuerySchema.parse({
      bookId: BOOK_ID,
      type: "note",
      anchorState: "unresolved",
      includeDeleted: "true",
      q: "  quote ",
      limit: "25",
    });
    expect(parsed.includeDeleted).toBe(true);
    expect(parsed.q).toBe("quote");
    expect(parsed.limit).toBe(25);
    expect(
      AnnotationListQuerySchema.safeParse({ includeDeleted: "false" }).data?.includeDeleted,
    ).toBe(false);
  });

  it("validates tombstone delete payload and envelope", () => {
    const tombstone = {
      deleted: true as const,
      publicId: ANNOTATION_ID,
      deletedAt: TIMESTAMP,
      revision: 2,
    };
    expect(TombstoneDeleteDataSchema.parse(tombstone)).toEqual(tombstone);
    expect(
      TombstoneDeleteEnvelopeSchema.safeParse({
        data: tombstone,
        meta: { requestId: REQUEST_ID },
      }).success,
    ).toBe(true);
    expect(TombstoneDeleteDataSchema.safeParse({ ...tombstone, deleted: false }).success).toBe(
      false,
    );
  });
});

describe("Vocabulary contracts (D-17, no SRS)", () => {
  it("matches domain VocabReviewStatus verbatim", () => {
    expect(VocabReviewStatusSchema.options).toEqual(["new", "learning", "saved"]);
    expect(VocabReviewStatusSchema.safeParse("known").success).toBe(false);
  });

  it("validates VocabularyEntry using context (not contextSnippet) and rejects SRS fields", () => {
    const entry = makeValidVocabEntry();
    expect(VocabularyEntrySchema.parse(entry)).toEqual(entry);
    expect(
      VocabularyEnvelopeSchema.safeParse({
        data: entry,
        meta: { requestId: REQUEST_ID },
      }).success,
    ).toBe(true);
    expect(
      VocabularyListEnvelopeSchema.safeParse({
        data: [entry],
        meta: { requestId: REQUEST_ID, nextCursor: null },
      }).success,
    ).toBe(true);

    // Reject SRS fields per D-17
    expect(VocabularyEntrySchema.safeParse({ ...entry, nextReviewAt: TIMESTAMP }).success).toBe(
      false,
    );
    expect(VocabularyEntrySchema.safeParse({ ...entry, easeFactor: 2.5 }).success).toBe(false);
    expect(VocabularyEntrySchema.safeParse({ ...entry, intervalDays: 3 }).success).toBe(false);
    expect(VocabularyEntrySchema.safeParse({ ...entry, contextSnippet: "nope" }).success).toBe(
      false,
    );
  });

  it("validates Create/Update vocabulary requests and rejects unknown/ownerId/SRS fields", () => {
    const create = CreateVocabularyRequestSchema.parse({
      term: "  Ubiquitous ",
      language: "en",
      context: "Found everywhere.",
      note: "Present everywhere at once.",
      reviewStatus: "learning",
    });
    expect(create.term).toBe("Ubiquitous");
    expect(create.reviewStatus).toBe("learning");

    expect(
      CreateVocabularyRequestSchema.safeParse({ term: "test", ownerId: OWNER_ID }).success,
    ).toBe(false);
    expect(
      CreateVocabularyRequestSchema.safeParse({ term: "test", contextSnippet: "old" }).success,
    ).toBe(false);
    expect(CreateVocabularyRequestSchema.safeParse({ term: "test", easeFactor: 2.5 }).success).toBe(
      false,
    );
    expect(CreateVocabularyRequestSchema.safeParse({ term: "a".repeat(201) }).success).toBe(false);

    expect(
      UpdateVocabularyRequestSchema.parse({
        reviewStatus: "saved",
        baseRevision: 2,
      }),
    ).toBeTruthy();
    expect(UpdateVocabularyRequestSchema.safeParse({ nextReviewAt: TIMESTAMP }).success).toBe(
      false,
    );
  });

  it("validates VocabularyListQuery", () => {
    const query = VocabularyListQuerySchema.parse({
      reviewStatus: "learning",
      q: "ephem",
      includeDeleted: "true",
      limit: "50",
    });
    expect(query.reviewStatus).toBe("learning");
    expect(query.includeDeleted).toBe(true);
    expect(query.limit).toBe(50);
  });
});

describe("Activity, sessions, and reading goal contracts", () => {
  it("matches domain estimation method and source literals", () => {
    expect(ReadingEstimationMethodSchema.value).toBe("active_events_capped_idle_v1");
    expect(ReadingSessionSourceSchema.options).toEqual(["web", "desktop"]);
  });

  it("validates ReadingSession and Start/Update requests", () => {
    const session = makeValidSession();
    expect(ReadingSessionSchema.parse(session)).toEqual(session);
    expect(
      ReadingSessionEnvelopeSchema.safeParse({
        data: session,
        meta: { requestId: REQUEST_ID },
      }).success,
    ).toBe(true);

    const start = StartReadingSessionRequestSchema.parse({
      bookId: BOOK_ID,
      source: "web",
      startedAt: TIMESTAMP,
      startProgress: 0.2,
    });
    expect(start.source).toBe("web");
    expect(
      StartReadingSessionRequestSchema.safeParse({ ...start, ownerId: OWNER_ID }).success,
    ).toBe(false);

    const update = UpdateReadingSessionRequestSchema.parse({
      endedAt: TIMESTAMP,
      durationMs: 60_000,
      activeEventCount: 5,
      endProgress: 0.35,
      pagesRead: 4,
    });
    expect(update.activeEventCount).toBe(5);
    expect(UpdateReadingSessionRequestSchema.safeParse({ ...update, durationMs: -1 }).success).toBe(
      false,
    );
  });

  it("enforces max 366-day window and from <= to on ReadingActivityQuery", () => {
    const valid = ReadingActivityQuerySchema.parse({
      from: "2026-01-01",
      to: "2026-12-31",
      bookId: BOOK_ID,
      limit: "30",
    });
    expect(valid.limit).toBe(30);

    // 367-day span (inclusive diff > 366 days)
    expect(
      ReadingActivityQuerySchema.safeParse({
        from: "2024-01-01",
        to: "2025-01-02",
      }).success,
    ).toBe(false);

    // from after to
    expect(
      ReadingActivityQuerySchema.safeParse({
        from: "2026-06-01",
        to: "2026-05-01",
      }).success,
    ).toBe(false);

    // Also supports ISO datetimes
    expect(
      ReadingActivityQuerySchema.safeParse({
        from: "2026-12-01T00:00:00.000Z",
        to: "2026-12-27T23:59:59.000Z",
      }).success,
    ).toBe(true);
  });

  it("validates DailyActivityBucket, GoalProgress, ActivityStatsSummary, and envelope", () => {
    const bucket = {
      date: "2026-12-27",
      durationMs: 1_200_000,
      sessionCount: 2,
      pagesRead: 12,
      progressDelta: 0.15,
    };
    expect(DailyActivityBucketSchema.parse(bucket)).toEqual(bucket);

    const item = {
      target: 30,
      actual: 20,
      ratio: 20 / 30,
      met: false,
    };
    expect(GoalProgressItemSchema.parse(item)).toEqual(item);

    const goalProgress = { dailyMinutes: item };
    expect(GoalProgressSchema.parse(goalProgress)).toEqual(goalProgress);

    const summary = {
      totalDurationMs: 1_200_000,
      totalSessions: 2,
      totalPagesRead: 12,
      totalProgressDelta: 0.15,
      activeDays: 1,
      currentStreakDays: 1,
      dailyBuckets: [bucket],
      goalProgress,
    };
    expect(ActivityStatsSummarySchema.parse(summary)).toEqual(summary);

    expect(
      ReadingActivityEnvelopeSchema.safeParse({
        data: {
          summary,
          sessions: [makeValidSession()],
        },
        meta: { requestId: REQUEST_ID, nextCursor: null },
      }).success,
    ).toBe(true);
  });

  it("validates ReadingGoal and UpsertReadingGoalRequest matching domain field names", () => {
    const goal = {
      dailyTargetMinutes: 30,
      weeklyTargetMinutes: 210,
      dailyTargetPages: 20,
      weeklyTargetPages: 140,
      timezone: "UTC",
      updatedAt: TIMESTAMP,
      revision: 1,
    };
    expect(ReadingGoalSchema.parse(goal)).toEqual(goal);
    expect(
      ReadingGoalEnvelopeSchema.safeParse({
        data: goal,
        meta: { requestId: REQUEST_ID },
      }).success,
    ).toBe(true);

    expect(
      UpsertReadingGoalRequestSchema.parse({
        dailyTargetMinutes: 45,
        weeklyTargetPages: 100,
        timezone: "Asia/Kolkata",
      }),
    ).toBeTruthy();

    // Reject unknown / old plan names
    expect(UpsertReadingGoalRequestSchema.safeParse({ dailyMinutesTarget: 30 }).success).toBe(
      false,
    );
    expect(UpsertReadingGoalRequestSchema.safeParse({ ownerId: OWNER_ID }).success).toBe(false);
  });
});
