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

  const handleUpdateFound = () => {
    if (!activeRegistration) {
      return;
    }
    const nextWorker = activeRegistration.installing;
    if (!nextWorker) {
      return;
    }
    installingWorker?.removeEventListener("statechange", handleStateChange);
    installingWorker = nextWorker;
    installingWorker.addEventListener("statechange", handleStateChange);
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
      }

      registration.addEventListener("updatefound", handleUpdateFound);

      intervalId = setInterval(() => {
        void registration.update().catch(() => {});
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

export function applySwUpdate(
  registration: Pick<ServiceWorkerRegistration, "waiting">,
  options: {
    readonly serviceWorker?: SwUpdateContainer;
    readonly reload?: () => void;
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

  let reloaded = false;
  const onControllerChange = () => {
    if (reloaded) {
      return;
    }
    reloaded = true;
    swContainer?.removeEventListener("controllerchange", onControllerChange);
    reload();
  };

  swContainer?.addEventListener("controllerchange", onControllerChange);
  waiting.postMessage({ type: "SKIP_WAITING" });
  return true;
}
