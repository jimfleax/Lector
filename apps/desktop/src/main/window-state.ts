import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const DEFAULT_WINDOW_WIDTH = 1080;
export const DEFAULT_WINDOW_HEIGHT = 760;
export const DEFAULT_WINDOW_MIN_WIDTH = 900;
export const DEFAULT_WINDOW_MIN_HEIGHT = 600;
export const WINDOW_STATE_FILENAME = "window-state.json";
export const WINDOW_STATE_SAVE_DEBOUNCE_MS = 500;

export interface WindowState {
  width: number;
  height: number;
  x?: number | undefined;
  y?: number | undefined;
  isMaximized: boolean;
}

export interface DisplayLike {
  workArea: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

export interface WindowStateTarget {
  on: (event: "resize" | "move" | "close", listener: () => void) => void;
  getBounds: () => { x: number; y: number; width: number; height: number };
  getNormalBounds: () => { x: number; y: number; width: number; height: number };
  isMaximized: () => boolean;
  isDestroyed: () => boolean;
}

function clampMin(value: number, min: number): number {
  return Number.isFinite(value) ? Math.max(Math.round(value), min) : min;
}

function getCenteredDefault(displays: DisplayLike[]): WindowState {
  const primary = displays[0]?.workArea;
  if (!primary) {
    return {
      width: DEFAULT_WINDOW_WIDTH,
      height: DEFAULT_WINDOW_HEIGHT,
      isMaximized: false,
    };
  }
  return {
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
    x: Math.round(primary.x + (primary.width - DEFAULT_WINDOW_WIDTH) / 2),
    y: Math.round(primary.y + (primary.height - DEFAULT_WINDOW_HEIGHT) / 2),
    isMaximized: false,
  };
}

function isBoundsVisibleOnDisplays(
  bounds: { x: number; y: number; width: number; height: number },
  displays: DisplayLike[],
): boolean {
  if (displays.length === 0) {
    return true;
  }
  const minVisible = 100;
  return displays.some(({ workArea }) => {
    const overlapX =
      Math.min(bounds.x + bounds.width, workArea.x + workArea.width) -
      Math.max(bounds.x, workArea.x);
    const overlapY =
      Math.min(bounds.y + bounds.height, workArea.y + workArea.height) -
      Math.max(bounds.y, workArea.y);
    return overlapX >= minVisible && overlapY >= minVisible;
  });
}

export function resolveWindowBounds(
  raw: Partial<WindowState> | null | undefined,
  displays: DisplayLike[],
): WindowState {
  if (!raw || typeof raw !== "object") {
    return getCenteredDefault(displays);
  }

  const width = clampMin(
    typeof raw.width === "number" ? raw.width : DEFAULT_WINDOW_WIDTH,
    DEFAULT_WINDOW_MIN_WIDTH,
  );
  const height = clampMin(
    typeof raw.height === "number" ? raw.height : DEFAULT_WINDOW_HEIGHT,
    DEFAULT_WINDOW_MIN_HEIGHT,
  );
  const isMaximized = raw.isMaximized === true;

  if (
    typeof raw.x === "number" &&
    Number.isFinite(raw.x) &&
    typeof raw.y === "number" &&
    Number.isFinite(raw.y)
  ) {
    const x = Math.round(raw.x);
    const y = Math.round(raw.y);
    if (isBoundsVisibleOnDisplays({ x, y, width, height }, displays)) {
      return { width, height, x, y, isMaximized };
    }
  }

  const centered = getCenteredDefault(displays);
  return {
    ...centered,
    isMaximized: false,
  };
}

export function loadWindowState(userDataDir: string, displays: DisplayLike[]): WindowState {
  const filePath = join(userDataDir, WINDOW_STATE_FILENAME);
  if (!existsSync(filePath)) {
    return getCenteredDefault(displays);
  }

  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as Partial<WindowState>;
    return resolveWindowBounds(parsed, displays);
  } catch {
    return getCenteredDefault(displays);
  }
}

export function saveWindowState(userDataDir: string, state: WindowState): void {
  const filePath = join(userDataDir, WINDOW_STATE_FILENAME);
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, JSON.stringify(state, null, 2), "utf8");
  } catch {
    // Best-effort persistence; never crash window lifecycle.
  }
}

export function attachWindowStatePersistence(
  win: WindowStateTarget,
  userDataDir: string,
  debounceMs: number = WINDOW_STATE_SAVE_DEBOUNCE_MS,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const captureAndSave = () => {
    if (win.isDestroyed()) {
      return;
    }
    const isMaximized = win.isMaximized();
    const bounds = isMaximized ? win.getNormalBounds() : win.getBounds();
    saveWindowState(userDataDir, {
      width: clampMin(bounds.width, DEFAULT_WINDOW_MIN_WIDTH),
      height: clampMin(bounds.height, DEFAULT_WINDOW_MIN_HEIGHT),
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      isMaximized,
    });
  };

  const scheduleSave = () => {
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = null;
      captureAndSave();
    }, debounceMs);
  };

  const flushNow = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    captureAndSave();
  };

  win.on("resize", scheduleSave);
  win.on("move", scheduleSave);
  win.on("close", flushNow);

  return () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
}
