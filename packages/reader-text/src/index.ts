/**
 * @lector/reader-text
 * TXT incremental reader and DOMPurify-sandboxed HTML engine (Phase 2).
 */
import type { ReaderCapabilities } from "@lector/reader-core";

export const textCapabilities: ReaderCapabilities = {
  reflowable: true,
  pagination: false,
  fontAdjustment: true,
  themeAdjustment: true,
  textSelection: true,
  zoom: false,
  toc: false,
};

export * from "./encoding.js";
export * from "./html-engine.js";
export * from "./sanitize.js";
export * from "./txt-engine.js";
