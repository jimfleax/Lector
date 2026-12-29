import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  attachWindowStatePersistence,
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_MIN_HEIGHT,
  DEFAULT_WINDOW_MIN_WIDTH,
  DEFAULT_WINDOW_WIDTH,
  type DisplayLike,
  loadWindowState,
  resolveWindowBounds,
  saveWindowState,
  type WindowState,
} from "./window-state.js";

const PRIMARY_DISPLAY: DisplayLike = {
  workArea: { x: 0, y: 0, width: 1920, height: 1080 },
};

const SECOND_DISPLAY: DisplayLike = {
  workArea: { x: 1920, y: 0, width: 1920, height: 1080 },
};

describe("window-state persistence", () => {
  let userDataDir: string;

  beforeEach(() => {
    userDataDir = mkdtempSync(join(tmpdir(), "lector-window-state-"));
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    rmSync(userDataDir, { recursive: true, force: true });
  });

  it("returns centered defaults when no saved file exists", () => {
    const state = loadWindowState(userDataDir, [PRIMARY_DISPLAY]);
    expect(state).toEqual({
      width: DEFAULT_WINDOW_WIDTH,
      height: DEFAULT_WINDOW_HEIGHT,
      x: Math.round((1920 - DEFAULT_WINDOW_WIDTH) / 2),
      y: Math.round((1080 - DEFAULT_WINDOW_HEIGHT) / 2),
      isMaximized: false,
    });
    expect(DEFAULT_WINDOW_WIDTH).toBe(1080);
    expect(DEFAULT_WINDOW_HEIGHT).toBe(760);
    expect(DEFAULT_WINDOW_MIN_WIDTH).toBe(900);
    expect(DEFAULT_WINDOW_MIN_HEIGHT).toBe(600);
  });

  it("persists and reloads valid bounds on primary or secondary display", () => {
    const saved: WindowState = {
      width: 1200,
      height: 820,
      x: 2000,
      y: 100,
      isMaximized: true,
    };
    saveWindowState(userDataDir, saved);

    const raw = JSON.parse(readFileSync(join(userDataDir, "window-state.json"), "utf8"));
    expect(raw).toEqual(saved);

    const loaded = loadWindowState(userDataDir, [PRIMARY_DISPLAY, SECOND_DISPLAY]);
    expect(loaded).toEqual(saved);
  });

  it("falls back to centered default when saved bounds are off-screen", () => {
    const offscreen: WindowState = {
      width: 1200,
      height: 800,
      x: 5000,
      y: 4000,
      isMaximized: false,
    };
    const resolved = resolveWindowBounds(offscreen, [PRIMARY_DISPLAY]);
    expect(resolved).toEqual({
      width: DEFAULT_WINDOW_WIDTH,
      height: DEFAULT_WINDOW_HEIGHT,
      x: Math.round((1920 - DEFAULT_WINDOW_WIDTH) / 2),
      y: Math.round((1080 - DEFAULT_WINDOW_HEIGHT) / 2),
      isMaximized: false,
    });
  });

  it("clamps width/height below minimum to 900x600", () => {
    const tiny: WindowState = {
      width: 400,
      height: 300,
      x: 100,
      y: 100,
      isMaximized: false,
    };
    const resolved = resolveWindowBounds(tiny, [PRIMARY_DISPLAY]);
    expect(resolved.width).toBe(900);
    expect(resolved.height).toBe(600);
    expect(resolved.x).toBe(100);
    expect(resolved.y).toBe(100);
  });

  it("recovers gracefully from corrupt JSON file", () => {
    writeFileSync(join(userDataDir, "window-state.json"), "{not-valid-json", "utf8");
    const state = loadWindowState(userDataDir, [PRIMARY_DISPLAY]);
    expect(state.width).toBe(DEFAULT_WINDOW_WIDTH);
    expect(state.height).toBe(DEFAULT_WINDOW_HEIGHT);
    expect(state.isMaximized).toBe(false);
  });

  it("debounces resize/move saves by 500ms and flushes immediately on close", () => {
    const listeners = new Map<string, () => void>();
    let bounds = { x: 120, y: 140, width: 1080, height: 760 };
    let maximized = false;

    const fakeWin = {
      on: (event: string, listener: () => void) => {
        listeners.set(event, listener);
      },
      getBounds: () => bounds,
      getNormalBounds: () => bounds,
      isMaximized: () => maximized,
      isDestroyed: () => false,
    };

    const statePath = join(userDataDir, "window-state.json");
    attachWindowStatePersistence(fakeWin, userDataDir);

    bounds = { x: 200, y: 160, width: 1120, height: 780 };
    listeners.get("resize")?.();
    listeners.get("move")?.();

    // Not written immediately
    expect(existsSync(statePath)).toBe(false);

    vi.advanceTimersByTime(499);
    expect(existsSync(statePath)).toBe(false);

    vi.advanceTimersByTime(1);
    expect(existsSync(statePath)).toBe(true);
    expect(JSON.parse(readFileSync(statePath, "utf8"))).toEqual({
      x: 200,
      y: 160,
      width: 1120,
      height: 780,
      isMaximized: false,
    });

    // Immediate save on close cancels pending debounce
    bounds = { x: 300, y: 180, width: 1280, height: 840 };
    maximized = true;
    listeners.get("resize")?.();
    listeners.get("close")?.();

    expect(JSON.parse(readFileSync(statePath, "utf8"))).toEqual({
      x: 300,
      y: 180,
      width: 1280,
      height: 840,
      isMaximized: true,
    });
  });
});
