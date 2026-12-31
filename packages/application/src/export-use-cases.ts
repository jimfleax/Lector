import {
  aggregateActivityStats,
  EXPORT_FORMAT_VERSION,
  EXPORT_LIMITS,
  type ExportCounts,
  type ExportJobRecord,
  type ExportManifest,
  escapeCsvCell,
  escapeHtml,
  formatSafeMarkdownNote,
  type PublicId,
  resolvePrivacySettings,
} from "@lector/domain";
import { AppError, NotFoundError, ValidationError } from "./errors.js";
import type {
  ExportArchiveBuilderPort,
  ExportDataSourcePort,
  ExportFileEntry,
  ExportJobRepository,
  ExportUserData,
} from "./export-ports.js";
import type { Clock, IdGenerator, UserRepository } from "./ports.js";

export interface BuildUserExportDeps {
  readonly users: UserRepository;
  readonly jobs: ExportJobRepository;
  readonly dataSource: ExportDataSourcePort;
  readonly archiveBuilder: ExportArchiveBuilderPort;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
}

export interface ListUserExportJobsDeps {
  readonly jobs: ExportJobRepository;
}

export interface BuildUserExportOptions {
  readonly includeAiHistory?: boolean | undefined;
}

export interface BuildUserExportResult {
  readonly job: ExportJobRecord;
  readonly manifest: ExportManifest;
  readonly zipBytes: Uint8Array;
}

function assertExportLimits(data: ExportUserData): void {
  if (data.books.length > EXPORT_LIMITS.maxBooks) {
    throw new ValidationError(`Your export has too many books to include at once (maximum ${EXPORT_LIMITS.maxBooks}).`);
  }
  if (data.collections.length > EXPORT_LIMITS.maxCollections) {
    throw new ValidationError(
      `Your export has too many collections to include at once (maximum ${EXPORT_LIMITS.maxCollections}).`,
    );
  }
  if (data.annotations.length > EXPORT_LIMITS.maxAnnotations) {
    throw new ValidationError(
      `Your export has too many highlights and notes to include at once (maximum ${EXPORT_LIMITS.maxAnnotations}).`,
    );
  }
  if (data.vocabulary.length > EXPORT_LIMITS.maxVocabulary) {
    throw new ValidationError(
      `Your export has too many saved words to include at once (maximum ${EXPORT_LIMITS.maxVocabulary}).`,
    );
  }
  if (data.reviews.length > EXPORT_LIMITS.maxReviews) {
    throw new ValidationError(`Your export has too many reviews to include at once (maximum ${EXPORT_LIMITS.maxReviews}).`);
  }
  if (data.sessions.length > EXPORT_LIMITS.maxSessions) {
    throw new ValidationError(
      `Your export has too many reading sessions to include at once (maximum ${EXPORT_LIMITS.maxSessions}).`,
    );
  }
}

function buildReadingActivityCsv(data: ExportUserData): string {
  const header = [
    "sessionId",
    "bookId",
    "startedAt",
    "endedAt",
    "durationMs",
    "activeEventCount",
    "pagesRead",
    "startProgress",
    "endProgress",
    "source",
  ].join(",");

  const rows = data.sessions.map((session) =>
    [
      session.publicId,
      session.bookId,
      session.startedAt instanceof Date
        ? session.startedAt.toISOString()
        : String(session.startedAt),
      session.endedAt instanceof Date
        ? session.endedAt.toISOString()
        : session.endedAt
          ? String(session.endedAt)
          : "",
      session.durationMs,
      session.activeEventCount,
      session.pagesRead ?? "",
      session.startProgress ?? "",
      session.endProgress ?? "",
      session.source,
    ]
      .map((cell) => escapeCsvCell(cell))
      .join(","),
  );

  return `${[header, ...rows].join("\n")}\n`;
}

function buildDailySummaryCsv(data: ExportUserData, now: Date): string {
  const stats = aggregateActivityStats(data.sessions, null, now);
  const header = ["date", "durationMs", "sessionCount", "pagesRead", "progressDelta"].join(",");
  const rows = stats.dailyBuckets.map((bucket) =>
    [bucket.date, bucket.durationMs, bucket.sessionCount, bucket.pagesRead, bucket.progressDelta]
      .map((cell) => escapeCsvCell(cell))
      .join(","),
  );
  return `${[header, ...rows].join("\n")}\n`;
}

function buildAnnotationsMarkdown(data: ExportUserData): string {
  if (data.annotations.length === 0) {
    return "# Annotations\n\nNo annotations recorded.\n";
  }
  const sections = data.annotations.map((entry) =>
    formatSafeMarkdownNote({
      title: entry.bookTitle ?? entry.bookId,
      body: entry.note ?? "",
      sourceQuote: entry.quote,
      createdAt: entry.createdAt,
    }),
  );
  return `# Annotations\n\n${sections.join("\n")}`;
}

function buildAnnotationsHtml(data: ExportUserData): string {
  const items = data.annotations
    .map((entry) => {
      const title = escapeHtml(entry.bookTitle ?? entry.bookId);
      const quote = entry.quote ? `<blockquote>${escapeHtml(entry.quote)}</blockquote>` : "";
      const note = entry.note ? `<p>${escapeHtml(entry.note)}</p>` : "";
      const created = entry.createdAt ? `<p><small>${escapeHtml(entry.createdAt)}</small></p>` : "";
      return `<article><h2>${title}</h2>${created}${quote}${note}</article>`;
    })
    .join("\n");

  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    '<head><meta charset="utf-8"><title>Lector Annotations</title></head>',
    "<body>",
    "<h1>Annotations</h1>",
    items || "<p>No annotations recorded.</p>",
    "</body>",
    "</html>",
  ].join("\n");
}

function buildReviewsMarkdown(data: ExportUserData): string {
  if (data.reviews.length === 0) {
    return "# Book Reviews\n\nNo reviews recorded.\n";
  }
  const sections = data.reviews.map((review) =>
    formatSafeMarkdownNote({
      title: `${review.bookId} (${review.rating}/5)`,
      body: review.note ?? "",
      createdAt:
        review.updatedAt instanceof Date
          ? review.updatedAt.toISOString()
          : String(review.updatedAt),
    }),
  );
  return `# Book Reviews\n\n${sections.join("\n")}`;
}

function buildReviewsHtml(data: ExportUserData): string {
  const items = data.reviews
    .map((review) => {
      const title = escapeHtml(`${review.bookId} (${review.rating}/5)`);
      const note = review.note ? `<p>${escapeHtml(review.note)}</p>` : "";
      const updated = escapeHtml(
        review.updatedAt instanceof Date
          ? review.updatedAt.toISOString()
          : String(review.updatedAt),
      );
      return `<article><h2>${title}</h2><p><small>${updated}</small></p>${note}</article>`;
    })
    .join("\n");

  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    '<head><meta charset="utf-8"><title>Lector Reviews</title></head>',
    "<body>",
    "<h1>Book Reviews</h1>",
    items || "<p>No reviews recorded.</p>",
    "</body>",
    "</html>",
  ].join("\n");
}

function buildReadme(manifest: Omit<ExportManifest, "files">): string {
  return [
    "# Lector Data Export",
    "",
    `- Format Version: ${manifest.formatVersion}`,
    `- Exported At: ${manifest.exportedAt}`,
    `- Job ID: ${manifest.jobId}`,
    `- AI History Included: ${manifest.includeAiHistory ? "yes" : "no"}`,
    "",
    "## Notice",
    "",
    "Commercial book binaries are excluded from this export archive (`excludesCommercialBinaries: true`).",
    "Only your personal metadata, reading progress, activity, annotations, vocabulary, private reviews,",
    "and goals are included.",
    "",
  ].join("\n");
}

const ZERO_COUNTS: ExportCounts = {
  books: 0,
  collections: 0,
  progress: 0,
  annotations: 0,
  vocabulary: 0,
  reviews: 0,
  goals: 0,
  sessions: 0,
};

export async function buildAndRecordUserExport(
  deps: BuildUserExportDeps,
  ownerId: PublicId,
  options?: BuildUserExportOptions,
): Promise<BuildUserExportResult> {
  const user = await deps.users.findByPublicId(ownerId);
  if (user === null) {
    throw new NotFoundError("We couldn't find your account.");
  }

  const privacy = resolvePrivacySettings(user.preferences.privacy);
  const includeAiHistory = options?.includeAiHistory ?? privacy.includeAiHistoryInExport;
  const now = deps.clock.now();
  const jobId = deps.idGenerator.generate();

  let job: ExportJobRecord = {
    publicId: jobId,
    ownerId,
    state: "pending",
    counts: ZERO_COUNTS,
    excludesCommercialBinaries: true,
    includeAiHistory,
    createdAt: now,
  };
  job = await deps.jobs.create(job);

  try {
    job = await deps.jobs.update({
      ...job,
      state: "streaming",
    });

    const data = await deps.dataSource.loadUserExportData(ownerId, { includeAiHistory });
    assertExportLimits(data);

    const aiHistory = includeAiHistory ? (data.aiHistory ?? []) : undefined;
    const counts: ExportCounts = {
      books: data.books.length,
      collections: data.collections.length,
      progress: data.progress.length,
      annotations: data.annotations.length,
      vocabulary: data.vocabulary.length,
      reviews: data.reviews.length,
      goals: data.goals.length,
      sessions: data.sessions.length,
      ...(includeAiHistory ? { aiHistory: aiHistory?.length ?? 0 } : {}),
    };

    const files: ExportFileEntry[] = [
      { path: "profile.json", content: JSON.stringify(data.profile, null, 2) },
      { path: "books.json", content: JSON.stringify(data.books, null, 2) },
      { path: "collections.json", content: JSON.stringify(data.collections, null, 2) },
      { path: "progress.json", content: JSON.stringify(data.progress, null, 2) },
      { path: "annotations.json", content: JSON.stringify(data.annotations, null, 2) },
      { path: "vocabulary.json", content: JSON.stringify(data.vocabulary, null, 2) },
      { path: "reviews.json", content: JSON.stringify(data.reviews, null, 2) },
      { path: "goals.json", content: JSON.stringify(data.goals, null, 2) },
      { path: "sessions.json", content: JSON.stringify(data.sessions, null, 2) },
      ...(includeAiHistory
        ? [{ path: "ai-history.json", content: JSON.stringify(aiHistory ?? [], null, 2) }]
        : []),
      { path: "reading-activity.csv", content: buildReadingActivityCsv(data) },
      { path: "daily-summary.csv", content: buildDailySummaryCsv(data, now) },
      { path: "notes/annotations.md", content: buildAnnotationsMarkdown(data) },
      { path: "notes/annotations.html", content: buildAnnotationsHtml(data) },
      { path: "notes/reviews.md", content: buildReviewsMarkdown(data) },
      { path: "notes/reviews.html", content: buildReviewsHtml(data) },
      {
        path: "README.md",
        content: buildReadme({
          formatVersion: EXPORT_FORMAT_VERSION,
          exportedAt: now.toISOString(),
          jobId,
          excludesCommercialBinaries: true,
          includeAiHistory,
          counts,
        }),
      },
    ];

    const manifestFiles = [...files.map((entry) => entry.path), "manifest.json"];
    const manifest: ExportManifest = {
      formatVersion: EXPORT_FORMAT_VERSION,
      exportedAt: now.toISOString(),
      jobId,
      excludesCommercialBinaries: true,
      includeAiHistory,
      counts,
      files: manifestFiles,
    };

    files.push({
      path: "manifest.json",
      content: JSON.stringify(manifest, null, 2),
    });

    const zipBytes = await deps.archiveBuilder.buildZip(files);
    if (zipBytes.byteLength > EXPORT_LIMITS.maxArchiveBytes) {
      throw new ValidationError(
        `Export archive exceeds maximum size limit (${EXPORT_LIMITS.maxArchiveBytes} bytes)`,
      );
    }

    const completedAt = deps.clock.now();
    job = await deps.jobs.update({
      ...job,
      state: "completed",
      counts,
      byteSize: zipBytes.byteLength,
      excludesCommercialBinaries: true,
      completedAt,
    });

    return { job, manifest, zipBytes };
  } catch (err) {
    const errorCode = err instanceof AppError ? err.code : "EXPORT_FAILED";
    try {
      await deps.jobs.update({
        ...job,
        state: "failed",
        errorCode,
      });
    } catch {
      // Do not mask the original export error if persisting the failed status also throws.
    }
    throw err;
  }
}

export async function listUserExportJobs(
  deps: ListUserExportJobsDeps,
  ownerId: PublicId,
): Promise<readonly ExportJobRecord[]> {
  return deps.jobs.listByOwner(ownerId);
}
