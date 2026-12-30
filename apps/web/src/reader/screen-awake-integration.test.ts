import type { BookRecord } from "@lector/contracts";
import { epubCapabilities } from "@lector/reader-epub";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { createSessionFileStore } from "../library/session-file-store.js";
import { ReaderShell } from "./ReaderShell.js";
import { createIdleWatchdog } from "./screen-awake-idle.js";
import { deriveControlVisibility } from "./useReaderController.js";

const BOOK_ID = "55555555-5555-5555-5555-555555555555";
const ISO_NOW = "2026-12-30T10:00:00.000Z";

function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
  return {
    publicId: BOOK_ID,
    title: "Enchiridion",
    authors: ["Epictetus"],
    format: "epub",
    sources: [{ kind: "web_upload", importedAt: ISO_NOW }],
    status: "reading",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("createIdleWatchdog", () => {
  it("fires onIdleChange(true) after timeoutMs even with zero initial events", () => {
    vi.useFakeTimers();
    const onIdleChange = vi.fn();
    const watchdog = createIdleWatchdog({ timeoutMs: 60_000, onIdleChange });

    watchdog.start();
    expect(watchdog.isIdle()).toBe(false);

    vi.advanceTimersByTime(59_999);
    expect(watchdog.isIdle()).toBe(false);
    expect(onIdleChange).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(watchdog.isIdle()).toBe(true);
    expect(onIdleChange).toHaveBeenCalledTimes(1);
    expect(onIdleChange).toHaveBeenCalledWith(true);

    watchdog.dispose();
  });

  it("resets active timer on passive recordActivity(false) but does not resume once idle", () => {
    vi.useFakeTimers();
    const onIdleChange = vi.fn();
    const watchdog = createIdleWatchdog({ timeoutMs: 60_000, onIdleChange });

    watchdog.start();
    vi.advanceTimersByTime(45_000);
    watchdog.recordActivity(false);

    vi.advanceTimersByTime(45_000);
    expect(watchdog.isIdle()).toBe(false);
    expect(onIdleChange).not.toHaveBeenCalled();

    vi.advanceTimersByTime(15_000);
    expect(watchdog.isIdle()).toBe(true);
    expect(onIdleChange).toHaveBeenCalledTimes(1);
    expect(onIdleChange).toHaveBeenCalledWith(true);

    watchdog.recordActivity(false);
    expect(watchdog.isIdle()).toBe(true);
    expect(onIdleChange).toHaveBeenCalledTimes(1);

    watchdog.dispose();
  });

  it("resumes from idle and re-arms timer on navigation recordActivity(true)", () => {
    vi.useFakeTimers();
    const onIdleChange = vi.fn();
    const watchdog = createIdleWatchdog({ timeoutMs: 30_000, onIdleChange });

    watchdog.start();
    vi.advanceTimersByTime(30_000);
    expect(watchdog.isIdle()).toBe(true);
    expect(onIdleChange).toHaveBeenLastCalledWith(true);

    watchdog.recordActivity(true);
    expect(watchdog.isIdle()).toBe(false);
    expect(onIdleChange).toHaveBeenLastCalledWith(false);
    expect(onIdleChange).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(29_999);
    expect(watchdog.isIdle()).toBe(false);

    vi.advanceTimersByTime(1);
    expect(watchdog.isIdle()).toBe(true);
    expect(onIdleChange).toHaveBeenLastCalledWith(true);
    expect(onIdleChange).toHaveBeenCalledTimes(3);

    watchdog.dispose();
  });

  it("clears pending timer on setHidden(true) and re-arms on setHidden(false) if not idle", () => {
    vi.useFakeTimers();
    const onIdleChange = vi.fn();
    const watchdog = createIdleWatchdog({ timeoutMs: 30_000, onIdleChange });

    watchdog.start();
    vi.advanceTimersByTime(20_000);
    watchdog.setHidden(true);

    vi.advanceTimersByTime(120_000);
    expect(watchdog.isIdle()).toBe(false);
    expect(onIdleChange).not.toHaveBeenCalled();

    watchdog.setHidden(false);
    vi.advanceTimersByTime(29_999);
    expect(watchdog.isIdle()).toBe(false);

    vi.advanceTimersByTime(1);
    expect(watchdog.isIdle()).toBe(true);
    expect(onIdleChange).toHaveBeenCalledTimes(1);
    expect(onIdleChange).toHaveBeenCalledWith(true);

    // Returning from hidden while already idle keeps idle state and does not emit again.
    watchdog.setHidden(true);
    watchdog.setHidden(false);
    vi.advanceTimersByTime(60_000);
    expect(watchdog.isIdle()).toBe(true);
    expect(onIdleChange).toHaveBeenCalledTimes(1);

    watchdog.dispose();
  });

  it("dynamically reschedules an active timer on setTimeoutMs", () => {
    vi.useFakeTimers();
    const onIdleChange = vi.fn();
    const watchdog = createIdleWatchdog({ timeoutMs: 60_000, onIdleChange });

    watchdog.start();
    vi.advanceTimersByTime(20_000);
    watchdog.setTimeoutMs(10_000);

    vi.advanceTimersByTime(9_999);
    expect(watchdog.isIdle()).toBe(false);

    vi.advanceTimersByTime(1);
    expect(watchdog.isIdle()).toBe(true);
    expect(onIdleChange).toHaveBeenCalledWith(true);

    watchdog.dispose();
  });

  it("clears idle state and re-arms timer on reset()", () => {
    vi.useFakeTimers();
    const onIdleChange = vi.fn();
    const watchdog = createIdleWatchdog({ timeoutMs: 30_000, onIdleChange });

    watchdog.start();
    vi.advanceTimersByTime(30_000);
    expect(watchdog.isIdle()).toBe(true);

    watchdog.reset();
    expect(watchdog.isIdle()).toBe(false);
    expect(onIdleChange).toHaveBeenLastCalledWith(false);
    expect(onIdleChange).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(29_999);
    expect(watchdog.isIdle()).toBe(false);

    vi.advanceTimersByTime(1);
    expect(watchdog.isIdle()).toBe(true);
    expect(onIdleChange).toHaveBeenCalledTimes(3);

    watchdog.dispose();
  });

  it("clears pending timer and ignores future calls after dispose()", () => {
    vi.useFakeTimers();
    const onIdleChange = vi.fn();
    const watchdog = createIdleWatchdog({ timeoutMs: 30_000, onIdleChange });

    watchdog.start();
    watchdog.dispose();

    vi.advanceTimersByTime(120_000);
    watchdog.recordActivity(true);
    watchdog.setHidden(false);
    watchdog.setTimeoutMs(10_000);
    watchdog.reset();

    vi.advanceTimersByTime(120_000);
    expect(watchdog.isIdle()).toBe(false);
    expect(onIdleChange).not.toHaveBeenCalled();
  });
});

describe("ReaderShell screen awake SSR smoke check", () => {
  it("renders cleanly without prompt dialog or screen-awake indicator when Wake Lock is unavailable", () => {
    const store = createSessionFileStore();
    const book = makeBook();
    const api = {
      getProgress: async () => null,
      upsertProgress: async () => {
        throw new Error("unused");
      },
    };

    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(ReaderShell, {
          book,
          api,
          fileStore: store,
          onBack: () => {},
          controller: {
            status: "ready",
            missingFile: false,
            capabilities: epubCapabilities,
            controls: deriveControlVisibility(epubCapabilities),
            locator: {
              format: "epub",
              engine: "reader-epub",
              native: { kind: "epub", href: "ch1.xhtml", progression: 0.25 },
              progression: 0.25,
            },
            progress: 0.25,
            toc: [],
            selection: null,
            presentation: { layout: "paginated", theme: "warm-paper", fontSize: 18 },
            zoom: { mode: "fit-width" },
            errorMessage: null,
            downloadProgress: null,
            cancelDownload: () => {},
            mountRef: () => {},
            open: async () => {},
            close: async () => {},
            reselectFile: async () => {},
            goTo: async () => {},
            applyPresentation: async () => {},
            setZoom: async () => {},
            stepPage: async () => {},
            clearSelection: () => {},
            applyDecorations: async () => {},
          },
        }),
      ),
    );

    expect(html).not.toContain('data-slot="screen-awake-prompt-dialog"');
    expect(html).not.toContain('data-slot="reader-screen-awake-indicator"');
  });
});
