/**
 * @lector/domain
 * Pure domain entities, value objects, and invariants.
 *
 * RULE: This package MUST NOT import Hono, Mongoose, Electron, Vite,
 * browser globals, or external provider SDKs.
 */

/** Opaque public resource identifier (UUID v4 string). */
export type PublicId = string;

export type BookFormat = "epub" | "pdf" | "txt" | "html";

export type ReadingStatus = "want_to_read" | "reading" | "finished" | "archived";

export type DevicePlatform = "web" | "desktop";

export interface BookIdentity {
  readonly id: PublicId;
  readonly ownerId: PublicId;
  readonly format: BookFormat;
  readonly title: string;
  readonly originalFilename: string;
}

export function normalizeProgress(progress: number): number {
  if (!Number.isFinite(progress)) return 0;
  if (progress < 0) return 0;
  if (progress > 1) return 1;
  return progress;
}
