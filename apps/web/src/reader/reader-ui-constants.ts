import {
  READER_PRESENTATION_BOUNDS as CORE_READER_PRESENTATION_BOUNDS,
  type ReaderEngine,
  clamp,
  clampProgress,
  isValidWpm,
} from "@lector/reader-core";
import { useEffect, useState } from "react";
import { copyTextToClipboard } from "../lib/clipboard.js";
import { getSafeLocalStorage as getLibSafeLocalStorage } from "../lib/storage.js";

/**
 * Canonical reader presentation bounds shared across UI sliders, local persistence,
 * and cloud preference sync (sourced from `@lector/reader-core`).
 */
export const READER_PRESENTATION_BOUNDS = {
  fontSize: {
    min: CORE_READER_PRESENTATION_BOUNDS.fontSize[0],
    max: CORE_READER_PRESENTATION_BOUNDS.fontSize[1],
  },
  lineHeight: {
    min: CORE_READER_PRESENTATION_BOUNDS.lineHeight[0],
    max: CORE_READER_PRESENTATION_BOUNDS.lineHeight[1],
  },
  margins: {
    min: CORE_READER_PRESENTATION_BOUNDS.margins[0],
    max: CORE_READER_PRESENTATION_BOUNDS.margins[1],
  },
  measureCh: { min: 40, max: 90 },
  letterSpacing: { min: -0.05, max: 0.2 },
} as const;

/**
 * Reusable 44×44px minimum touch target expansion for coarse pointers.
 */
export const READER_TOUCH_HIT_TARGET_CLASS =
  "relative [@media(pointer:coarse)]:min-h-10 [@media(pointer:coarse)]:min-w-10 [@media(pointer:coarse)]:before:content-[''] [@media(pointer:coarse)]:before:absolute [@media(pointer:coarse)]:before:left-1/2 [@media(pointer:coarse)]:before:top-1/2 [@media(pointer:coarse)]:before:-translate-x-1/2 [@media(pointer:coarse)]:before:-translate-y-1/2 [@media(pointer:coarse)]:before:size-11";

/**
 * Compact 44×44px pseudo-element hit target for small progress bar markers/dots.
 */
export const READER_MARKER_HIT_TARGET_CLASS =
  "[@media(pointer:coarse)]:before:content-[''] [@media(pointer:coarse)]:before:absolute [@media(pointer:coarse)]:before:left-1/2 [@media(pointer:coarse)]:before:top-1/2 [@media(pointer:coarse)]:before:-translate-x-1/2 [@media(pointer:coarse)]:before:-translate-y-1/2 [@media(pointer:coarse)]:before:size-11";

export function getSafeLocalStorage(explicit?: Storage | null): Storage | null {
  if (explicit !== undefined) {
    return explicit;
  }
  const fromLib = getLibSafeLocalStorage();
  if (fromLib) {
    return fromLib;
  }
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore restricted window.localStorage access.
  }
  return null;
}

export { clamp as clampNumber, clampProgress, isValidWpm };

export function subscribeMediaQuery(
  media: MediaQueryList,
  listener: (event: MediaQueryListEvent) => void,
): () => void {
  if (typeof media.addEventListener === "function") {
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  }
  const legacy = media as MediaQueryList & {
    addListener?: (fn: (event: MediaQueryListEvent) => void) => void;
    removeListener?: (fn: (event: MediaQueryListEvent) => void) => void;
  };
  if (typeof legacy.addListener === "function") {
    legacy.addListener(listener);
    return () => legacy.removeListener?.(listener);
  }
  return () => {};
}

export function useReaderMediaQuery(query: string, defaultMatches = false): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    try {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
        return defaultMatches;
      }
      return window.matchMedia(query).matches;
    } catch {
      return defaultMatches;
    }
  });

  useEffect(() => {
    try {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
        return undefined;
      }
      const media = window.matchMedia(query);
      setMatches(media.matches);
      return subscribeMediaQuery(media, (event) => setMatches(event.matches));
    } catch {
      return undefined;
    }
  }, [query]);

  return matches;
}

export function copyReaderText(text: string): Promise<boolean> {
  return copyTextToClipboard(text);
}

function stableCanonicalValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(stableCanonicalValue);
  }
  const sorted: Record<string, unknown> = {};
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record).sort()) {
    const entry = record[key];
    if (entry !== undefined) {
      sorted[key] = stableCanonicalValue(entry);
    }
  }
  return sorted;
}

/**
 * Key-order-independent canonical JSON string for payloads and anchor comparison.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(stableCanonicalValue(value));
}

export function anchorsEqual(
  a: { readonly kind: string } | null | undefined,
  b: { readonly kind: string } | null | undefined,
): boolean {
  if (a === b) {
    return true;
  }
  if (!a || !b) {
    return !a && !b;
  }
  if (a.kind !== b.kind) {
    return false;
  }
  return canonicalJson(a) === canonicalJson(b);
}

export interface FontCapableEngine {
  registerFontFace(
    family: string,
    data: Blob | ArrayBuffer,
    descriptors?: FontFaceDescriptors,
  ): Promise<void>;
}

export interface StepPageEngine {
  stepPage(delta: -1 | 1): Promise<void>;
}

export function isFontCapableEngine(
  engine: ReaderEngine | null,
): engine is ReaderEngine & FontCapableEngine {
  return (
    engine !== null &&
    "registerFontFace" in engine &&
    typeof (engine as Partial<FontCapableEngine>).registerFontFace === "function"
  );
}

export function isStepPageEngine(
  engine: ReaderEngine | null,
): engine is ReaderEngine & StepPageEngine {
  return (
    engine !== null &&
    "stepPage" in engine &&
    typeof (engine as Partial<StepPageEngine>).stepPage === "function"
  );
}

export interface BundledFontFaceRule {
  readonly url: string;
  readonly weight: string;
  readonly style: string;
  readonly unicodeRange?: string;
}

const bundledRulesCache = new Map<string, readonly BundledFontFaceRule[]>();
const bundledBufferCache = new Map<string, Promise<ArrayBuffer | null>>();

export function findBundledFontFaceRulesCached(family: string): readonly BundledFontFaceRule[] {
  if (typeof document === "undefined") {
    return [];
  }
  const normalizedTarget = family.replace(/["']/g, "").trim().toLowerCase();
  const cached = bundledRulesCache.get(normalizedTarget);
  if (cached && cached.length > 0) {
    return cached;
  }
  const baseHref = typeof window !== "undefined" ? window.location.href : undefined;
  const matches: BundledFontFaceRule[] = [];
  for (let i = 0; i < document.styleSheets.length; i += 1) {
    const sheet = document.styleSheets[i];
    if (!sheet) continue;
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (let j = 0; j < rules.length; j += 1) {
      const rule = rules[j];
      if (!rule || !(rule instanceof CSSFontFaceRule)) {
        continue;
      }
      const ruleFamily = rule.style.fontFamily.replace(/["']/g, "").trim().toLowerCase();
      if (ruleFamily !== normalizedTarget) {
        continue;
      }
      const src = rule.style.getPropertyValue("src");
      const urlMatch = /url\((?:["']?)([^"')]+)(?:["']?)\)/.exec(src);
      if (!urlMatch?.[1]) {
        continue;
      }
      let resolvedUrl = urlMatch[1];
      const resolveBase = sheet.href ?? baseHref;
      if (resolveBase) {
        try {
          resolvedUrl = new URL(urlMatch[1], resolveBase).toString();
        } catch {
          // Keep original URL if parsing fails.
        }
      }
      const weight = rule.style.fontWeight || "400";
      const style = rule.style.fontStyle || "normal";
      const unicodeRange = rule.style.getPropertyValue("unicode-range").trim();
      matches.push({
        url: resolvedUrl,
        weight,
        style,
        ...(unicodeRange ? { unicodeRange } : {}),
      });
    }
  }
  if (matches.length > 0) {
    bundledRulesCache.set(normalizedTarget, matches);
  }
  return matches;
}

export function fetchBundledFontBufferCached(url: string): Promise<ArrayBuffer | null> {
  const existing = bundledBufferCache.get(url);
  if (existing) {
    return existing;
  }
  const request = fetch(url)
    .then((res) => (res.ok ? res.arrayBuffer() : null))
    .catch(() => {
      bundledBufferCache.delete(url);
      return null;
    });
  bundledBufferCache.set(url, request);
  return request;
}

export function prefetchBundledFontBuffers(family: string): void {
  if (typeof fetch !== "function" || typeof document === "undefined") {
    return;
  }
  const rules = findBundledFontFaceRulesCached(family);
  for (const rule of rules) {
    void fetchBundledFontBufferCached(rule.url);
  }
}

export function resetBundledFontCachesForTests(): void {
  bundledRulesCache.clear();
  bundledBufferCache.clear();
}

/**
 * Deselects active text ranges in the host window and any nested reader iframes
 * (including iframes mounted inside Shadow DOM such as `<foliate-view>`).
 */
export function clearAllReaderTextSelections(root?: ParentNode | null): void {
  if (typeof window !== "undefined") {
    try {
      window.getSelection?.()?.removeAllRanges();
    } catch {
      // Ignore selection API errors.
    }
  }
  const startNode =
    root ??
    (typeof document !== "undefined" ? document.getElementById("lector-book-content") : null);
  if (!startNode) {
    return;
  }
  const visited = new WeakSet<ParentNode>();
  const clearIframesIn = (node: ParentNode) => {
    const iframes = node.querySelectorAll?.("iframe") ?? [];
    for (let i = 0; i < iframes.length; i += 1) {
      const iframe = iframes[i] as HTMLIFrameElement | undefined;
      try {
        iframe?.contentDocument?.getSelection?.()?.removeAllRanges();
      } catch {
        // Ignore sandboxed / opaque-origin iframe errors.
      }
    }
  };
  const visit = (node: ParentNode) => {
    if (visited.has(node)) {
      return;
    }
    visited.add(node);
    clearIframesIn(node);
    // Target custom elements that commonly own shadow roots before falling back to full scan.
    const foliateViews = node.querySelectorAll?.("foliate-view") ?? [];
    if (foliateViews.length > 0) {
      for (let i = 0; i < foliateViews.length; i += 1) {
        const shadow = (foliateViews[i] as { shadowRoot?: ShadowRoot | null } | undefined)
          ?.shadowRoot;
        if (shadow) {
          visit(shadow);
        }
      }
      return;
    }
    const elements = node.querySelectorAll?.("*") ?? [];
    for (let i = 0; i < elements.length; i += 1) {
      const shadow = (elements[i] as { shadowRoot?: ShadowRoot | null } | undefined)?.shadowRoot;
      if (shadow) {
        visit(shadow);
      }
    }
  };
  visit(startNode);
}
