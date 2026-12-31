import { deferredRevokeObjectUrl } from "../lib/browser.js";

export type QuoteCardThemeId = "paper" | "sepia" | "midnight";

export interface QuoteCardPayload {
  readonly text: string;
  readonly bookTitle?: string | undefined;
  readonly author?: string | undefined;
}

export interface QuoteCardThemePalette {
  readonly id: QuoteCardThemeId;
  readonly label: string;
  readonly background: string;
  readonly surfaceAccent: string;
  readonly ink: string;
  readonly muted: string;
  readonly divider: string;
  readonly quoteMark: string;
  readonly wordmark: string;
  readonly swatchBorder: string;
}

export const QUOTE_CARD_WIDTH = 1080;
export const QUOTE_CARD_HEIGHT = 1350;

export const QUOTE_CARD_THEMES: Record<QuoteCardThemeId, QuoteCardThemePalette> = {
  paper: {
    id: "paper",
    label: "Paper",
    background: "#faf8f4",
    surfaceAccent: "#f1ede4",
    ink: "#1c1a17",
    muted: "#5f5a52",
    divider: "#d8d1c5",
    quoteMark: "#c7bcae",
    wordmark: "#8a8275",
    swatchBorder: "#d5cec2",
  },
  sepia: {
    id: "sepia",
    label: "Sepia",
    background: "#f2e7d3",
    surfaceAccent: "#e7d8be",
    ink: "#322417",
    muted: "#6d5740",
    divider: "#cbb696",
    quoteMark: "#b89f7c",
    wordmark: "#7e674d",
    swatchBorder: "#c4b090",
  },
  midnight: {
    id: "midnight",
    label: "Midnight",
    background: "#13151a",
    surfaceAccent: "#1b1f27",
    ink: "#eceef2",
    muted: "#9ca3b0",
    divider: "#2f3542",
    quoteMark: "#3c4454",
    wordmark: "#727b8c",
    swatchBorder: "#3a4252",
  },
};

export const QUOTE_CARD_THEME_LIST: readonly QuoteCardThemePalette[] = [
  QUOTE_CARD_THEMES.paper,
  QUOTE_CARD_THEMES.sepia,
  QUOTE_CARD_THEMES.midnight,
];

export interface WrappedQuoteLayout {
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly lines: readonly string[];
  readonly truncated: boolean;
}

export type MeasureTextWidth = (text: string, fontSize: number) => number;

function defaultMeasureTextWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) {
    if (ch === " ") {
      width += fontSize * 0.28;
    } else if (/[ilIjtfr.,;:'"!]/.test(ch)) {
      width += fontSize * 0.28;
    } else if (/[mwMW]/.test(ch)) {
      width += fontSize * 0.78;
    } else if (/[A-Z]/.test(ch)) {
      width += fontSize * 0.6;
    } else {
      width += fontSize * 0.48;
    }
  }
  return width;
}

function splitLongToken(
  token: string,
  maxWidth: number,
  fontSize: number,
  measure: MeasureTextWidth,
): string[] {
  const parts: string[] = [];
  let current = "";
  for (const ch of token) {
    const candidate = current + ch;
    if (current.length > 0 && measure(candidate, fontSize) > maxWidth) {
      parts.push(current);
      current = ch;
    } else {
      current = candidate;
    }
  }
  if (current.length > 0) {
    parts.push(current);
  }
  return parts;
}

/**
 * Pure word-wrap helper that preserves explicit newlines and breaks overly long tokens.
 */
export function wrapTextToLines(
  rawText: string,
  maxWidth: number,
  fontSize: number,
  measure: MeasureTextWidth = defaultMeasureTextWidth,
): string[] {
  const normalized = rawText.replace(/\r\n/g, "\n").trim();
  if (normalized === "" || maxWidth <= 0) {
    return [];
  }

  const lines: string[] = [];
  const paragraphs = normalized.split("\n");

  for (const paragraph of paragraphs) {
    const trimmed = paragraph.trim();
    if (trimmed === "") {
      if (lines.length > 0 && lines[lines.length - 1] !== "") {
        lines.push("");
      }
      continue;
    }

    const words = trimmed.split(/\s+/);
    let currentLine = "";

    for (const word of words) {
      const candidate = currentLine === "" ? word : `${currentLine} ${word}`;
      if (measure(candidate, fontSize) <= maxWidth) {
        currentLine = candidate;
        continue;
      }

      if (currentLine !== "") {
        lines.push(currentLine);
        currentLine = "";
      }

      if (measure(word, fontSize) <= maxWidth) {
        currentLine = word;
      } else {
        const chunks = splitLongToken(word, maxWidth, fontSize, measure);
        for (let i = 0; i < chunks.length - 1; i += 1) {
          lines.push(chunks[i] ?? "");
        }
        currentLine = chunks[chunks.length - 1] ?? "";
      }
    }

    if (currentLine !== "") {
      lines.push(currentLine);
    }
  }

  return lines;
}

export interface FitQuoteLayoutOptions {
  readonly maxWidth: number;
  readonly maxHeight: number;
  readonly maxFontSize?: number | undefined;
  readonly minFontSize?: number | undefined;
  readonly step?: number | undefined;
  readonly lineHeightRatio?: number | undefined;
  readonly measure?: MeasureTextWidth | undefined;
}

/**
 * Finds the largest serif font size that fits the quote within maxWidth x maxHeight.
 * Truncates the final line with an ellipsis only if the text still overflows at minFontSize.
 */
export function fitQuoteLayout(text: string, options: FitQuoteLayoutOptions): WrappedQuoteLayout {
  const {
    maxWidth,
    maxHeight,
    maxFontSize = 62,
    minFontSize = 26,
    step = 2,
    lineHeightRatio = 1.42,
    measure = defaultMeasureTextWidth,
  } = options;

  const cleanText = text.trim();
  if (cleanText === "") {
    return {
      fontSize: maxFontSize,
      lineHeight: maxFontSize * lineHeightRatio,
      lines: [],
      truncated: false,
    };
  }

  for (let fontSize = maxFontSize; fontSize >= minFontSize; fontSize -= step) {
    const lineHeight = Math.round(fontSize * lineHeightRatio);
    const lines = wrapTextToLines(cleanText, maxWidth, fontSize, measure);
    if (lines.length * lineHeight <= maxHeight) {
      return { fontSize, lineHeight, lines, truncated: false };
    }
  }

  const fontSize = minFontSize;
  const lineHeight = Math.round(fontSize * lineHeightRatio);
  const maxLines = Math.max(1, Math.floor(maxHeight / lineHeight));
  const lines = wrapTextToLines(cleanText, maxWidth, fontSize, measure);
  if (lines.length <= maxLines) {
    return { fontSize, lineHeight, lines, truncated: false };
  }

  const clipped = lines.slice(0, maxLines);
  let lastLine = (clipped[maxLines - 1] ?? "").replace(/[\s.,;:!?-]+$/, "");
  while (lastLine.length > 0 && measure(`${lastLine}…`, fontSize) > maxWidth) {
    lastLine = lastLine.slice(0, -1).replace(/[\s.,;:!?-]+$/, "");
  }
  clipped[maxLines - 1] = `${lastLine}…`;

  return { fontSize, lineHeight, lines: clipped, truncated: true };
}

/**
 * Produces a filesystem-safe PNG filename derived from book title or quote text.
 */
export function sanitizeQuoteCardFilename(payload: QuoteCardPayload): string {
  const source = payload.bookTitle?.trim() || payload.text.trim().slice(0, 48) || "quote";
  const slug = source
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

  return `lector-${slug || "quote"}.png`;
}

function drawSerifFont(
  ctx: CanvasRenderingContext2D,
  size: number,
  weight: "normal" | "500" | "italic" = "normal",
): void {
  const prefix = weight === "italic" ? "italic " : weight === "500" ? "500 " : "";
  ctx.font = `${prefix}${size}px Georgia, "Iowan Old Style", "Palatino Linotype", "Times New Roman", serif`;
}

function drawSansFont(
  ctx: CanvasRenderingContext2D,
  size: number,
  weight: "normal" | "500" | "600" = "normal",
): void {
  const prefix = weight === "normal" ? "" : `${weight} `;
  ctx.font = `${prefix}${size}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
}

/**
 * Renders a 1080x1350 (4:5 portrait) minimalist editorial quote card onto a Canvas 2D element.
 */
export function renderQuoteCardToCanvas(
  canvas: HTMLCanvasElement,
  payload: QuoteCardPayload,
  themeId: QuoteCardThemeId = "paper",
): void {
  const theme = QUOTE_CARD_THEMES[themeId];
  canvas.width = QUOTE_CARD_WIDTH;
  canvas.height = QUOTE_CARD_HEIGHT;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context is unavailable.");
  }

  const marginX = 112;
  const topPadding = 128;
  const bottomPadding = 104;
  const contentWidth = QUOTE_CARD_WIDTH - marginX * 2;

  // Background fill
  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, QUOTE_CARD_WIDTH, QUOTE_CARD_HEIGHT);

  // Subtle editorial border inset
  ctx.strokeStyle = theme.surfaceAccent;
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, QUOTE_CARD_WIDTH - 72, QUOTE_CARD_HEIGHT - 72);

  // Subtle opening quotation mark
  ctx.fillStyle = theme.quoteMark;
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  drawSerifFont(ctx, 180, "normal");
  ctx.fillText("\u201C", marginX - 10, topPadding - 44);

  // Attribution dimensions
  const bookTitle = payload.bookTitle?.trim() ?? "";
  const author = payload.author?.trim() ?? "";
  const hasAttribution = bookTitle !== "" || author !== "";
  const footerHeight = hasAttribution ? 168 : 84;

  const quoteAreaTop = topPadding + 116;
  const quoteAreaBottom = QUOTE_CARD_HEIGHT - bottomPadding - footerHeight;
  const quoteAreaHeight = Math.max(200, quoteAreaBottom - quoteAreaTop);

  const layout = fitQuoteLayout(payload.text, {
    maxWidth: contentWidth,
    maxHeight: quoteAreaHeight,
    maxFontSize: 60,
    minFontSize: 26,
    step: 2,
    lineHeightRatio: 1.42,
    measure: (line, fontSize) => {
      drawSerifFont(ctx, fontSize, "normal");
      return ctx.measureText(line).width;
    },
  });

  // Vertically center quote text within the editorial region
  const textBlockHeight = layout.lines.length * layout.lineHeight;
  const startY = quoteAreaTop + Math.max(0, (quoteAreaHeight - textBlockHeight) * 0.42);

  ctx.fillStyle = theme.ink;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  drawSerifFont(ctx, layout.fontSize, "normal");

  layout.lines.forEach((line, index) => {
    ctx.fillText(line, marginX, startY + index * layout.lineHeight);
  });

  // Thin horizontal divider above attribution / footer
  const dividerY = QUOTE_CARD_HEIGHT - bottomPadding - (hasAttribution ? 128 : 44);
  ctx.fillStyle = theme.divider;
  ctx.fillRect(marginX, dividerY, 72, 2);

  // Book title + author attribution
  let attributionY = dividerY + 28;
  if (bookTitle !== "") {
    ctx.fillStyle = theme.ink;
    drawSerifFont(ctx, 28, "italic");
    const titleLines = wrapTextToLines(
      bookTitle,
      contentWidth - 180,
      28,
      (s) => ctx.measureText(s).width,
    );
    const titleLine = titleLines[0] ?? bookTitle;
    ctx.fillText(
      titleLines.length > 1 ? `${titleLine.slice(0, -1)}…` : titleLine,
      marginX,
      attributionY,
    );
    attributionY += 40;
  }

  if (author !== "") {
    ctx.fillStyle = theme.muted;
    drawSansFont(ctx, 22, "normal");
    const authorLines = wrapTextToLines(
      author,
      contentWidth - 180,
      22,
      (s) => ctx.measureText(s).width,
    );
    const authorLine = authorLines[0] ?? author;
    ctx.fillText(
      authorLines.length > 1 ? `${authorLine.slice(0, -1)}…` : authorLine,
      marginX,
      attributionY,
    );
  }

  // Subtle bottom-right Lector wordmark
  ctx.fillStyle = theme.wordmark;
  ctx.textAlign = "right";
  ctx.textBaseline = "bottom";
  drawSansFont(ctx, 22, "600");
  ctx.fillText("LECTOR", QUOTE_CARD_WIDTH - marginX, QUOTE_CARD_HEIGHT - bottomPadding + 8);
}

/**
 * Renders the quote card to an offscreen canvas and encodes it as a PNG Blob.
 */
export function renderQuoteCardToPngBlob(
  payload: QuoteCardPayload,
  themeId: QuoteCardThemeId = "paper",
): Promise<Blob> {
  if (typeof document === "undefined") {
    return Promise.reject(new Error("Canvas rendering requires a browser environment."));
  }
  const canvas = document.createElement("canvas");
  renderQuoteCardToCanvas(canvas, payload, themeId);

  return new Promise<Blob>((resolve, reject) => {
    if (typeof canvas.toBlob !== "function") {
      reject(new Error("Canvas PNG export is unavailable."));
      return;
    }
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("Failed to encode quote card PNG."));
        return;
      }
      resolve(blob);
    }, "image/png");
  });
}

export interface DownloadQuoteCardResult {
  readonly ok: boolean;
  readonly filename?: string | undefined;
  readonly error?: string | undefined;
}

/**
 * Triggers a browser download of the rendered quote card PNG.
 */
export async function downloadQuoteCardPng(
  payload: QuoteCardPayload,
  themeId: QuoteCardThemeId = "paper",
): Promise<DownloadQuoteCardResult> {
  if (
    typeof document === "undefined" ||
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function"
  ) {
    return { ok: false, error: "Image download is not supported in this browser." };
  }

  try {
    const blob = await renderQuoteCardToPngBlob(payload, themeId);
    const filename = sanitizeQuoteCardFilename(payload);
    const objectUrl = URL.createObjectURL(blob);
    try {
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = filename;
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } finally {
      deferredRevokeObjectUrl(objectUrl, 1000);
    }
    return { ok: true, filename };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not download quote card image.",
    };
  }
}

export interface CopyQuoteCardResult {
  readonly ok: boolean;
  readonly error?: string | undefined;
}

/**
 * Copies the rendered quote card PNG to the system clipboard when supported.
 */
export async function copyQuoteCardPngToClipboard(
  payload: QuoteCardPayload,
  themeId: QuoteCardThemeId = "paper",
): Promise<CopyQuoteCardResult> {
  const canCopy =
    typeof navigator !== "undefined" &&
    typeof navigator.clipboard?.write === "function" &&
    typeof ClipboardItem === "function";

  if (!canCopy) {
    return { ok: false, error: "Clipboard image copy is not supported in this browser." };
  }

  try {
    const blob = await renderQuoteCardToPngBlob(payload, themeId);
    const item = new ClipboardItem({ "image/png": blob });
    await navigator.clipboard.write([item]);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not copy quote card image.",
    };
  }
}
