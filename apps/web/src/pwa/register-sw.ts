const HOUR_MS = 60 * 60 * 1000;

export interface ShouldRegisterSwOptions {
  readonly isProd: boolean;
  readonly isDesktop: boolean;
  readonly hasServiceWorker: boolean;
}

export function shouldRegisterSw(options: ShouldRegisterSwOptions): boolean {
  return options.isProd && !options.isDesktop && options.hasServiceWorker;
}

export interface RegisterServiceWorkerOptions {
  readonly swUrl?: string;
  readonly scope?: string;
  readonly updateIntervalMs?: number;
  readonly onUpdateAvailable?: (registration: ServiceWorkerRegistration) => void;
}

export function registerServiceWorker(options: RegisterServiceWorkerOptions = {}): () => void {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
    return () => {};
  }

  const { swUrl = "/sw.js", scope = "/", updateIntervalMs = HOUR_MS, onUpdateAvailable } = options;

  let cancelled = false;
  let intervalId: ReturnType<typeof setInterval> | null = null;
  let activeRegistration: ServiceWorkerRegistration | null = null;
  let installingWorker: ServiceWorker | null = null;

  const notifyUpdate = (registration: ServiceWorkerRegistration) => {
    if (!cancelled) {
      onUpdateAvailable?.(registration);
    }
  };

  const handleStateChange = () => {
    if (
      installingWorker &&
      installingWorker.state === "installed" &&
      navigator.serviceWorker.controller &&
      activeRegistration
    ) {
      notifyUpdate(activeRegistration);
    }
  };

  const trackInstalling = (worker: ServiceWorker | null) => {
    if (!worker) {
      return;
    }
    installingWorker?.removeEventListener("statechange", handleStateChange);
    installingWorker = worker;
    installingWorker.addEventListener("statechange", handleStateChange);
  };

  const handleUpdateFound = () => {
    if (!activeRegistration) {
      return;
    }
    trackInstalling(activeRegistration.installing);
  };

  void navigator.serviceWorker
    .register(swUrl, { scope })
    .then((registration) => {
      if (cancelled) {
        return;
      }
      activeRegistration = registration;

      if (registration.waiting) {
        notifyUpdate(registration);
      } else if (registration.installing) {
        trackInstalling(registration.installing);
      }

      registration.addEventListener("updatefound", handleUpdateFound);

      intervalId = setInterval(() => {
        void registration.update().catch((err) => {
          if (import.meta.env.DEV) {
            console.warn("[pwa] Service worker update check failed:", err);
          }
        });
      }, updateIntervalMs);
    })
    .catch(() => {
      // Registration failures are non-fatal; app continues without SW.
    });

  return () => {
    cancelled = true;
    if (intervalId !== null) {
      clearInterval(intervalId);
      intervalId = null;
    }
    installingWorker?.removeEventListener("statechange", handleStateChange);
    activeRegistration?.removeEventListener("updatefound", handleUpdateFound);
  };
}

export interface SwUpdateContainer {
  addEventListener(type: "controllerchange", listener: () => void): void;
  removeEventListener(type: "controllerchange", listener: () => void): void;
}

const DEFAULT_SW_ACTIVATE_TIMEOUT_MS = 10_000;

export function applySwUpdate(
  registration: Pick<ServiceWorkerRegistration, "waiting">,
  options: {
    readonly serviceWorker?: SwUpdateContainer;
    readonly reload?: () => void;
    readonly timeoutMs?: number;
    readonly onCleanup?: (cleanup: () => void) => void;
  } = {},
): boolean {
  const waiting = registration.waiting;
  if (!waiting) {
    return false;
  }

  const swContainer =
    options.serviceWorker ??
    (typeof navigator !== "undefined" ? navigator.serviceWorker : undefined);
  const reload =
    options.reload ?? (typeof window !== "undefined" ? () => window.location.reload() : () => {});
  const timeoutMs = options.timeoutMs ?? DEFAULT_SW_ACTIVATE_TIMEOUT_MS;

  let finished = false;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const cleanup = () => {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
    swContainer?.removeEventListener("controllerchange", onControllerChange);
  };

  const onControllerChange = () => {
    if (finished) {
      return;
    }
    finished = true;
    cleanup();
    reload();
  };

  swContainer?.addEventListener("controllerchange", onControllerChange);
  if (timeoutMs > 0) {
    timeoutId = setTimeout(() => {
      if (!finished) {
        finished = true;
        cleanup();
      }
    }, timeoutMs);
  }
  options.onCleanup?.(() => {
    finished = true;
    cleanup();
  });

  waiting.postMessage({ type: "SKIP_WAITING" });
  return true;
}
