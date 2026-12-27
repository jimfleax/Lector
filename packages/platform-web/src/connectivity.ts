/**
 * @lector/platform-web — Foreground connectivity monitor.
 *
 * Treats `navigator.onLine` strictly as a hint. Real connectivity is always
 * verified by an actual API request from the sync coordinator.
 */

export type ConnectivityEvent = "online" | "offline" | "focus" | "visible";

export interface ConnectivityHint {
  readonly navigatorOnline: boolean | null;
  readonly visible: boolean;
  readonly lastEvent: ConnectivityEvent | null;
  readonly lastChangedAt: string | null;
}

export interface ConnectivityChange {
  readonly event: ConnectivityEvent;
  readonly hint: ConnectivityHint;
}

export type ConnectivityListener = (change: ConnectivityChange) => void;

export interface EventTargetLike {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface DocumentLike extends EventTargetLike {
  readonly visibilityState?: string | undefined;
}

export interface NavigatorLike {
  readonly onLine?: boolean | undefined;
}

export interface ConnectivityMonitorOptions {
  readonly windowTarget?: EventTargetLike | null | undefined;
  readonly documentTarget?: DocumentLike | null | undefined;
  readonly navigatorTarget?: NavigatorLike | null | undefined;
  readonly now?: (() => string) | undefined;
}

export interface ConnectivityMonitor {
  start(): void;
  stop(): void;
  getHint(): ConnectivityHint;
  subscribe(listener: ConnectivityListener): () => void;
}

export function createConnectivityMonitor(
  options: ConnectivityMonitorOptions = {},
): ConnectivityMonitor {
  const win =
    options.windowTarget !== undefined
      ? options.windowTarget
      : typeof globalThis.window !== "undefined"
        ? globalThis.window
        : null;
  const doc =
    options.documentTarget !== undefined
      ? options.documentTarget
      : typeof globalThis.document !== "undefined"
        ? globalThis.document
        : null;
  const nav =
    options.navigatorTarget !== undefined
      ? options.navigatorTarget
      : typeof globalThis.navigator !== "undefined"
        ? globalThis.navigator
        : null;
  const now = options.now ?? (() => new Date().toISOString());

  const listeners = new Set<ConnectivityListener>();
  let started = false;
  let lastEvent: ConnectivityEvent | null = null;
  let lastChangedAt: string | null = null;

  function getHint(): ConnectivityHint {
    return {
      navigatorOnline: typeof nav?.onLine === "boolean" ? nav.onLine : null,
      visible: doc?.visibilityState === undefined ? true : doc.visibilityState === "visible",
      lastEvent,
      lastChangedAt,
    };
  }

  function emit(event: ConnectivityEvent): void {
    lastEvent = event;
    lastChangedAt = now();
    const change: ConnectivityChange = { event, hint: getHint() };
    for (const listener of listeners) {
      listener(change);
    }
  }

  const handleOnline = () => emit("online");
  const handleOffline = () => emit("offline");
  const handleFocus = () => emit("focus");
  const handleVisibilityChange = () => {
    if (doc?.visibilityState === "visible") {
      emit("visible");
    }
  };

  function start(): void {
    if (started) return;
    started = true;
    win?.addEventListener("online", handleOnline);
    win?.addEventListener("offline", handleOffline);
    win?.addEventListener("focus", handleFocus);
    doc?.addEventListener("visibilitychange", handleVisibilityChange);
  }

  function stop(): void {
    if (!started) return;
    started = false;
    win?.removeEventListener("online", handleOnline);
    win?.removeEventListener("offline", handleOffline);
    win?.removeEventListener("focus", handleFocus);
    doc?.removeEventListener("visibilitychange", handleVisibilityChange);
  }

  function subscribe(listener: ConnectivityListener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  return {
    start,
    stop,
    getHint,
    subscribe,
  };
}
