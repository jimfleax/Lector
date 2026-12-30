import { type RefObject, useCallback, useEffect, useState } from "react";

export interface UseFullscreenResult {
  readonly isFullscreen: boolean;
  readonly isSupported: boolean;
  readonly fullscreenElement: HTMLElement | null;
  readonly toggleFullscreen: () => Promise<void>;
  readonly exitFullscreen: () => Promise<void>;
}

function getFullscreenElement(): HTMLElement | null {
  try {
    if (typeof document === "undefined") {
      return null;
    }
    const el = document.fullscreenElement;
    return typeof HTMLElement !== "undefined" && el instanceof HTMLElement ? el : null;
  } catch {
    return null;
  }
}

/**
 * Resolves the element that portals inside `targetElement` should mount into
 * while browser Fullscreen API top-layer mode is active. Returns `undefined`
 * when no custom container override is needed (allowing default `document.body`).
 */
export function resolveFullscreenPortalContainer(
  fullscreenElement: HTMLElement | null,
  targetElement: HTMLElement | null,
  documentElement?: Element | null,
): HTMLElement | undefined {
  if (!fullscreenElement || !targetElement) {
    return undefined;
  }
  if (documentElement && fullscreenElement === documentElement) {
    return undefined;
  }
  if (fullscreenElement === targetElement || fullscreenElement.contains(targetElement)) {
    return fullscreenElement;
  }
  return undefined;
}

function getFullscreenSupported(): boolean {
  try {
    if (typeof document === "undefined") {
      return false;
    }
    return Boolean(
      document.fullscreenEnabled &&
        typeof document.documentElement?.requestFullscreen === "function",
    );
  } catch {
    return false;
  }
}

function getIsFullscreen(): boolean {
  try {
    if (typeof document === "undefined") {
      return false;
    }
    return Boolean(document.fullscreenElement);
  } catch {
    return false;
  }
}

export function useFullscreen(targetRef?: RefObject<HTMLElement | null>): UseFullscreenResult {
  const [isSupported, setIsSupported] = useState<boolean>(() => getFullscreenSupported());
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => getIsFullscreen());
  const [fullscreenElement, setFullscreenElement] = useState<HTMLElement | null>(() =>
    getFullscreenElement(),
  );

  useEffect(() => {
    setIsSupported(getFullscreenSupported());
    setIsFullscreen(getIsFullscreen());
    setFullscreenElement(getFullscreenElement());

    if (typeof document === "undefined") {
      return undefined;
    }
    const handleFullscreenChange = () => {
      setIsFullscreen(getIsFullscreen());
      setFullscreenElement(getFullscreenElement());
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
    };
  }, []);

  const exitFullscreen = useCallback(async (): Promise<void> => {
    try {
      if (typeof document === "undefined" || !document.fullscreenElement) {
        return;
      }
      await document.exitFullscreen();
    } catch {
      // Swallow rejected fullscreen promises cleanly (e.g. user gesture or sandbox restrictions).
    }
  }, []);

  const toggleFullscreen = useCallback(async (): Promise<void> => {
    try {
      if (typeof document === "undefined") {
        return;
      }
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      const target = targetRef?.current ?? document.documentElement;
      if (target && typeof target.requestFullscreen === "function") {
        await target.requestFullscreen();
      }
    } catch {
      // Swallow rejected fullscreen promises cleanly.
    }
  }, [targetRef]);

  return {
    isFullscreen,
    isSupported,
    fullscreenElement,
    toggleFullscreen,
    exitFullscreen,
  };
}
