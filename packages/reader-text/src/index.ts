/**
 * @lector/reader-text
 * TXT and sanitized HTML reader adapter boundary (Phase 2).
 */
import type { ReaderCapabilities } from "@lector/reader-core";

export const textCapabilities: ReaderCapabilities = {
  reflowable: true,
  pagination: false,
  fontAdjustment: true,
  themeAdjustment: true,
  textSelection: true,
};
