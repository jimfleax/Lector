/**
 * @lector/reader-pdf
 * PDF.js adapter boundary (Phase 2).
 */
import type { ReaderCapabilities } from "@lector/reader-core";

export const pdfCapabilities: ReaderCapabilities = {
  reflowable: false,
  pagination: true,
  fontAdjustment: false,
  themeAdjustment: true,
  textSelection: true,
};
