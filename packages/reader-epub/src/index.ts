/**
 * @lector/reader-epub
 * EPUB engine adapter boundary.
 * Engine selection (Readium Web vs epub.js) is pending Phase 2 validation spike.
 */
import type { ReaderCapabilities } from "@lector/reader-core";

export const epubCapabilities: ReaderCapabilities = {
  reflowable: true,
  pagination: true,
  fontAdjustment: true,
  themeAdjustment: true,
  textSelection: true,
};
