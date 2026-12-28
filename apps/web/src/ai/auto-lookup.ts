import { AI_REQUEST_LIMITS, type AiTask } from "@lector/contracts";

export const AI_CONSENT_STORAGE_KEY = "lector:ai-consent-version:v1";
export const AUTO_LOOKUP_STORAGE_KEY = "lector:reader-auto-lookup:v1";
export const TRANSLATE_LANGUAGE_STORAGE_KEY = "lector:ai-translate-target:v1";
export const DEFAULT_LOOKUP_CONTEXT_CHARS = 300;
export const AUTO_LOOKUP_DEBOUNCE_MS = 300;

export interface TranslateLanguageOption {
  readonly code: string;
  readonly label: string;
}

export const TRANSLATE_LANGUAGE_OPTIONS: readonly TranslateLanguageOption[] = [
  { code: "en", label: "English" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "hi", label: "Hindi" },
  { code: "it", label: "Italian" },
  { code: "pt", label: "Portuguese" },
  { code: "ja", label: "Japanese" },
  { code: "ko", label: "Korean" },
  { code: "zh", label: "Chinese" },
  { code: "ar", label: "Arabic" },
  { code: "ru", label: "Russian" },
];

const SENTENCE_PUNCTUATION_RE = /[.!?]/;

/**
 * Classifies a selected excerpt into the default context-aware AI lookup task:
 * - 1–3 words (<=120 chars, no sentence punctuation) -> `define`
 * - Longer text up to 1500 chars -> `explain`
 * - Passages >1500 chars -> `summarize`
 */
export function classifySelectionTask(selectedText: string): AiTask {
  const trimmed = selectedText.trim();
  if (trimmed === "") {
    return "define";
  }
  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
  if (
    wordCount >= 1 &&
    wordCount <= 3 &&
    trimmed.length <= AI_REQUEST_LIMITS.defineMaxChars &&
    !SENTENCE_PUNCTUATION_RE.test(trimmed)
  ) {
    return "define";
  }
  if (trimmed.length <= AI_REQUEST_LIMITS.explainMaxChars) {
    return "explain";
  }
  return "summarize";
}

/**
 * Trims and clamps context slices safely within backend AI request limits.
 */
export function clampLookupContext(
  contextBefore?: string | undefined,
  contextAfter?: string | undefined,
  maxChars: number = DEFAULT_LOOKUP_CONTEXT_CHARS,
): { readonly contextBefore?: string; readonly contextAfter?: string } {
  const beforeLimit = Math.min(maxChars, AI_REQUEST_LIMITS.maxContextBeforeChars);
  const afterLimit = Math.min(maxChars, AI_REQUEST_LIMITS.maxContextAfterChars);
  const beforeClean = contextBefore?.trim();
  const afterClean = contextAfter?.trim();
  const clampedBefore =
    beforeClean && beforeClean.length > 0
      ? beforeClean.length > beforeLimit
        ? beforeClean.slice(beforeClean.length - beforeLimit).trim()
        : beforeClean
      : undefined;
  const clampedAfter =
    afterClean && afterClean.length > 0
      ? afterClean.length > afterLimit
        ? afterClean.slice(0, afterLimit).trim()
        : afterClean
      : undefined;
  return {
    ...(clampedBefore !== undefined && clampedBefore.length > 0
      ? { contextBefore: clampedBefore }
      : {}),
    ...(clampedAfter !== undefined && clampedAfter.length > 0
      ? { contextAfter: clampedAfter }
      : {}),
  };
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return null;
    }
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readAcceptedAiConsentVersion(
  storage: Storage | null = getSafeStorage(),
): string | null {
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(AI_CONSENT_STORAGE_KEY);
    return raw && raw.trim() !== "" ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function writeAcceptedAiConsentVersion(
  version: string,
  storage: Storage | null = getSafeStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(AI_CONSENT_STORAGE_KEY, version.trim());
  } catch {
    // Ignore storage quota/private mode failures.
  }
}

export function clearAcceptedAiConsentVersion(storage: Storage | null = getSafeStorage()): void {
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(AI_CONSENT_STORAGE_KEY);
  } catch {
    // Ignore storage failures.
  }
}

export function readStoredAutoLookup(storage: Storage | null = getSafeStorage()): boolean {
  if (!storage) {
    return true;
  }
  try {
    const raw = storage.getItem(AUTO_LOOKUP_STORAGE_KEY);
    if (raw === "false" || raw === "0") {
      return false;
    }
    if (raw === "true" || raw === "1") {
      return true;
    }
    return true;
  } catch {
    return true;
  }
}

export function writeStoredAutoLookup(
  enabled: boolean,
  storage: Storage | null = getSafeStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(AUTO_LOOKUP_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // Ignore storage failures.
  }
}

function getDefaultTranslateLanguage(): string {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.language === "string") {
      const subtag = navigator.language.split("-")[0]?.trim().toLowerCase() ?? "";
      if (TRANSLATE_LANGUAGE_OPTIONS.some((opt) => opt.code === subtag)) {
        return subtag;
      }
    }
  } catch {
    // Ignore navigator access errors.
  }
  return "es";
}

export function readStoredTranslateLanguage(storage: Storage | null = getSafeStorage()): string {
  if (!storage) {
    return getDefaultTranslateLanguage();
  }
  try {
    const raw = storage.getItem(TRANSLATE_LANGUAGE_STORAGE_KEY)?.trim().toLowerCase();
    if (raw && raw.length >= 2 && raw.length <= AI_REQUEST_LIMITS.maxLanguageLength) {
      return raw;
    }
    return getDefaultTranslateLanguage();
  } catch {
    return getDefaultTranslateLanguage();
  }
}

export function writeStoredTranslateLanguage(
  language: string,
  storage: Storage | null = getSafeStorage(),
): void {
  if (!storage) {
    return;
  }
  const normalized = language.trim().toLowerCase();
  if (normalized === "" || normalized.length > AI_REQUEST_LIMITS.maxLanguageLength) {
    return;
  }
  try {
    storage.setItem(TRANSLATE_LANGUAGE_STORAGE_KEY, normalized);
  } catch {
    // Ignore storage failures.
  }
}

export type FormattedAiBlock =
  | { readonly kind: "heading"; readonly text: string }
  | { readonly kind: "bullet"; readonly items: readonly string[] }
  | { readonly kind: "paragraph"; readonly text: string };

/**
 * Strips light inline markdown markers (`**`, `__`, `` ` ``) safely so AI prose
 * renders as clean plain text without ever injecting raw HTML.
 */
function stripInlineMarkdown(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .trim();
}

/**
 * Parses plain-text AI output into safe, structured prose blocks (headings,
 * bullet lists, paragraphs) for clean typographic rendering in the sidebar.
 */
export function formatAiOutputBlocks(rawText: string): readonly FormattedAiBlock[] {
  const normalized = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (normalized === "") {
    return [];
  }
  const lines = normalized.split("\n");
  const blocks: FormattedAiBlock[] = [];
  let paragraphLines: string[] = [];
  let bulletItems: string[] = [];

  const flushParagraph = () => {
    if (paragraphLines.length > 0) {
      const joined = stripInlineMarkdown(paragraphLines.join(" "));
      if (joined !== "") {
        blocks.push({ kind: "paragraph", text: joined });
      }
      paragraphLines = [];
    }
  };

  const flushBullets = () => {
    if (bulletItems.length > 0) {
      blocks.push({ kind: "bullet", items: bulletItems });
      bulletItems = [];
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === "") {
      flushParagraph();
      flushBullets();
      continue;
    }
    const headingMatch = /^#{1,4}\s+(.+)$/.exec(line);
    if (headingMatch?.[1]) {
      flushParagraph();
      flushBullets();
      blocks.push({ kind: "heading", text: stripInlineMarkdown(headingMatch[1]) });
      continue;
    }
    const boldHeadingMatch = /^\*\*([^*]{2,60})\*\*:?$/.exec(line);
    if (boldHeadingMatch?.[1]) {
      flushParagraph();
      flushBullets();
      blocks.push({ kind: "heading", text: boldHeadingMatch[1].trim() });
      continue;
    }
    const bulletMatch = /^(?:[-*•]|\d+[.)])\s+(.+)$/.exec(line);
    if (bulletMatch?.[1]) {
      flushParagraph();
      bulletItems.push(stripInlineMarkdown(bulletMatch[1]));
      continue;
    }
    flushBullets();
    paragraphLines.push(line);
  }

  flushParagraph();
  flushBullets();
  return blocks;
}

/**
 * Strips script/control characters safely when copying or showing compact quotes.
 */
export function truncateSelectionQuote(text: string, maxChars = 220): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxChars) {
    return cleaned;
  }
  return `${cleaned.slice(0, maxChars).trim()}…`;
}
