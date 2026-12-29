/**
 * @lector/reader-pdf
 * PDF.js display-layer adapter boundary (Phase 2).
 */
import type { ReaderCapabilities } from "@lector/reader-core";

export const pdfCapabilities: ReaderCapabilities = {
  reflowable: false,
  pagination: true,
  fontAdjustment: false,
  themeAdjustment: true,
  textSelection: true,
  zoom: true,
  toc: true,
};

export * from "./coordinates.js";
export * from "./pdf-cover.js";
export * from "./pdf-engine.js";
