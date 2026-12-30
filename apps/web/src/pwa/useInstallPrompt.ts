import { useCallback, useEffect, useState } from "react";

export const INSTALL_DISMISSED_STORAGE_KEY = "lector:pwa:install-dismissed";

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: readonly string[];
  readonly userChoice: Promise<{
    readonly outcome: "accepted" | "dismissed";
    readonly platform: string;
  }>;
  prompt(): Promise<void>;
}

interface NavigatorWithStandalone extends Navigator {
  readonly standalone?: boolean;
}

function getStandaloneMediaQuery(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return null;
  }
  return window.matchMedia("(display-mode: standalone)");
}

export function isStandaloneDisplayMode(
  mediaQuery: MediaQueryList | null = getStandaloneMediaQuery(),
): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const matchesStandalone = mediaQuery?.matches === true;
  const iosStandalone =
    (window.navigator as NavigatorWithStandalone | undefined)?.standalone === true;
  return matchesStandalone || iosStandalone;
}

function readDismissed(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      window.localStorage.getItem(INSTALL_DISMISSED_STORAGE_KEY) === "1"
    );
  } catch {
    return false;
  }
}

function writeDismissed(): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(INSTALL_DISMISSED_STORAGE_KEY, "1");
    }
  } catch {
    // Ignore storage errors (private browsing / quota).
  }
}

export interface UseInstallPromptResult {
  readonly isInstallable: boolean;
  readonly isInstalled: boolean;
  readonly isDismissed: boolean;
  readonly promptInstall: () => Promise<"accepted" | "dismissed" | "unavailable">;
  readonly dismiss: () => void;
}

export function useInstallPrompt(enabled = true): UseInstallPromptResult {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() => isStandaloneDisplayMode());
  const [isDismissed, setIsDismissed] = useState<boolean>(() => readDismissed());

  useEffect(() => {
    if (!enabled || typeof window === "undefined") {
      return;
    }

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    const mediaQuery = getStandaloneMediaQuery();
    if (isStandaloneDisplayMode(mediaQuery)) {
      setIsInstalled(true);
    }
    const handleDisplayModeChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setIsInstalled(true);
        setDeferredPrompt(null);
      }
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);
    mediaQuery?.addEventListener("change", handleDisplayModeChange);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
      mediaQuery?.removeEventListener("change", handleDisplayModeChange);
    };
  }, [enabled]);

  const dismiss = useCallback(() => {
    setIsDismissed(true);
    writeDismissed();
  }, []);

  const promptInstall = useCallback(async (): Promise<"accepted" | "dismissed" | "unavailable"> => {
    if (!deferredPrompt) {
      return "unavailable";
    }
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      setDeferredPrompt(null);
      if (choice.outcome === "accepted") {
        setIsInstalled(true);
      } else {
        setIsDismissed(true);
        writeDismissed();
      }
      return choice.outcome;
    } catch {
      setDeferredPrompt(null);
      return "unavailable";
    }
  }, [deferredPrompt]);

  return {
    isInstallable: enabled && deferredPrompt !== null,
    isInstalled,
    isDismissed,
    promptInstall,
    dismiss,
  };
}
