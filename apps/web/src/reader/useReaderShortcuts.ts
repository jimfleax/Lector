import { useEffect, useRef } from "react";

export type ReaderShortcutAction =
  | "next-page"
  | "prev-page"
  | "go-start"
  | "go-end"
  | "go-to-location"
  | "toggle-reader-mode"
  | "toggle-fullscreen"
  | "toggle-toc"
  | "toggle-annotations"
  | "toggle-read-aloud"
  | "bookmark"
  | "decrease-font-size"
  | "increase-font-size"
  | "toggle-shortcuts"
  | "escape";

export interface ReaderKeyEventTargetLike {
  readonly tagName?: string | undefined;
  readonly isContentEditable?: boolean | undefined;
  readonly getAttribute?: ((name: string) => string | null) | undefined;
  readonly closest?: ((selector: string) => unknown) | undefined;
}

export interface ReaderKeyEventLike {
  readonly key: string;
  readonly ctrlKey?: boolean | undefined;
  readonly metaKey?: boolean | undefined;
  readonly altKey?: boolean | undefined;
  readonly shiftKey?: boolean | undefined;
  readonly defaultPrevented?: boolean | undefined;
  readonly isComposing?: boolean | undefined;
  readonly target?: EventTarget | ReaderKeyEventTargetLike | null | undefined;
}

const IGNORED_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

function isEditableTarget(target: ReaderKeyEventLike["target"]): boolean {
  if (!target || typeof target !== "object") {
    return false;
  }
  const el = target as ReaderKeyEventTargetLike;
  if (typeof el.tagName === "string" && IGNORED_TAGS.has(el.tagName.toUpperCase())) {
    return true;
  }
  if (el.isContentEditable === true) {
    return true;
  }
  if (typeof el.getAttribute === "function") {
    const attr = el.getAttribute("contenteditable");
    if (attr === "" || attr === "true" || attr === "plaintext-only") {
      return true;
    }
  }
  if (
    typeof el.closest === "function" &&
    el.closest(
      'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]',
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Pure key event classifier for reader shortcuts.
 * Ignores editable form controls and modifier combos except Shift+Space.
 */
export function classifyReaderKeyEvent(event: ReaderKeyEventLike): ReaderShortcutAction | null {
  if (event.defaultPrevented || event.isComposing) {
    return null;
  }
  if (isEditableTarget(event.target)) {
    return null;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return null;
  }

  const key = event.key;
  if (key === " ") {
    return event.shiftKey ? "prev-page" : "next-page";
  }

  switch (key) {
    case "ArrowRight":
    case "PageDown":
      return "next-page";
    case "ArrowLeft":
    case "PageUp":
      return "prev-page";
    case "Home":
      return "go-start";
    case "End":
      return "go-end";
    case "g":
    case "G":
      return "go-to-location";
    case "r":
    case "R":
      return "toggle-reader-mode";
    case "f":
    case "F":
      return "toggle-fullscreen";
    case "t":
    case "T":
      return "toggle-toc";
    case "a":
    case "A":
      return "toggle-annotations";
    case "l":
    case "L":
      return "toggle-read-aloud";
    case "b":
    case "B":
      return "bookmark";
    case "[":
      return "decrease-font-size";
    case "]":
      return "increase-font-size";
    case "?":
      return "toggle-shortcuts";
    case "Escape":
      return "escape";
    default:
      return null;
  }
}

export interface ReaderShortcutHandlers {
  readonly onNextPage?: (() => void) | undefined;
  readonly onPrevPage?: (() => void) | undefined;
  readonly onGoStart?: (() => void) | undefined;
  readonly onGoEnd?: (() => void) | undefined;
  readonly onGoToLocation?: (() => void) | undefined;
  readonly onToggleReaderMode?: (() => void) | undefined;
  readonly onToggleFullscreen?: (() => void) | undefined;
  readonly onToggleToc?: (() => void) | undefined;
  readonly onToggleAnnotations?: (() => void) | undefined;
  readonly onToggleReadAloud?: (() => void) | undefined;
  readonly onBookmark?: (() => void) | undefined;
  readonly onDecreaseFontSize?: (() => void) | undefined;
  readonly onIncreaseFontSize?: (() => void) | undefined;
  readonly onToggleShortcuts?: (() => void) | undefined;
  readonly onEscape?: (() => void) | undefined;
}

export interface UseReaderShortcutsOptions {
  readonly enabled?: boolean | undefined;
}

function dispatchShortcut(action: ReaderShortcutAction, handlers: ReaderShortcutHandlers): boolean {
  switch (action) {
    case "next-page":
      if (!handlers.onNextPage) return false;
      handlers.onNextPage();
      return true;
    case "prev-page":
      if (!handlers.onPrevPage) return false;
      handlers.onPrevPage();
      return true;
    case "go-start":
      if (!handlers.onGoStart) return false;
      handlers.onGoStart();
      return true;
    case "go-end":
      if (!handlers.onGoEnd) return false;
      handlers.onGoEnd();
      return true;
    case "go-to-location":
      if (!handlers.onGoToLocation) return false;
      handlers.onGoToLocation();
      return true;
    case "toggle-reader-mode":
      if (!handlers.onToggleReaderMode) return false;
      handlers.onToggleReaderMode();
      return true;
    case "toggle-fullscreen":
      if (!handlers.onToggleFullscreen) return false;
      handlers.onToggleFullscreen();
      return true;
    case "toggle-toc":
      if (!handlers.onToggleToc) return false;
      handlers.onToggleToc();
      return true;
    case "toggle-annotations":
      if (!handlers.onToggleAnnotations) return false;
      handlers.onToggleAnnotations();
      return true;
    case "toggle-read-aloud":
      if (!handlers.onToggleReadAloud) return false;
      handlers.onToggleReadAloud();
      return true;
    case "bookmark":
      if (!handlers.onBookmark) return false;
      handlers.onBookmark();
      return true;
    case "decrease-font-size":
      if (!handlers.onDecreaseFontSize) return false;
      handlers.onDecreaseFontSize();
      return true;
    case "increase-font-size":
      if (!handlers.onIncreaseFontSize) return false;
      handlers.onIncreaseFontSize();
      return true;
    case "toggle-shortcuts":
      if (!handlers.onToggleShortcuts) return false;
      handlers.onToggleShortcuts();
      return true;
    case "escape":
      if (!handlers.onEscape) return false;
      handlers.onEscape();
      return true;
  }
}

export function useReaderShortcuts(
  handlers: ReaderShortcutHandlers,
  options: UseReaderShortcutsOptions = {},
): void {
  const { enabled = true } = options;
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!enabled || typeof window === "undefined") {
      return undefined;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      const action = classifyReaderKeyEvent(event);
      if (!action) {
        return;
      }
      if (dispatchShortcut(action, handlersRef.current)) {
        event.preventDefault();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [enabled]);
}

export interface ReaderShortcutSpec {
  readonly action: ReaderShortcutAction;
  readonly group: "Navigation" | "Reading & panels" | "Typography";
  readonly label: string;
  readonly keys: readonly string[];
}

export const READER_SHORTCUT_SPECS: readonly ReaderShortcutSpec[] = [
  {
    action: "next-page",
    group: "Navigation",
    label: "Next page",
    keys: ["→", "PageDown", "Space"],
  },
  {
    action: "prev-page",
    group: "Navigation",
    label: "Previous page",
    keys: ["←", "PageUp", "Shift + Space"],
  },
  { action: "go-start", group: "Navigation", label: "Go to start", keys: ["Home"] },
  { action: "go-end", group: "Navigation", label: "Go to end", keys: ["End"] },
  {
    action: "go-to-location",
    group: "Navigation",
    label: "Go to location / page",
    keys: ["G"],
  },
  {
    action: "toggle-reader-mode",
    group: "Reading & panels",
    label: "Toggle Reader Mode",
    keys: ["R"],
  },
  {
    action: "toggle-fullscreen",
    group: "Reading & panels",
    label: "Toggle fullscreen",
    keys: ["F"],
  },
  { action: "toggle-toc", group: "Reading & panels", label: "Table of contents", keys: ["T"] },
  { action: "toggle-annotations", group: "Reading & panels", label: "Annotations", keys: ["A"] },
  { action: "toggle-read-aloud", group: "Reading & panels", label: "Read aloud", keys: ["L"] },
  { action: "bookmark", group: "Reading & panels", label: "Bookmark location", keys: ["B"] },
  {
    action: "toggle-shortcuts",
    group: "Reading & panels",
    label: "Keyboard shortcuts",
    keys: ["?"],
  },
  { action: "escape", group: "Reading & panels", label: "Close panel / exit mode", keys: ["Esc"] },
  { action: "decrease-font-size", group: "Typography", label: "Decrease font size", keys: ["["] },
  { action: "increase-font-size", group: "Typography", label: "Increase font size", keys: ["]"] },
];
