import { type RefObject, useCallback, useEffect, useState } from "react";

export interface UseFullscreenResult {
  readonly isFullscreen: boolean;
  readonly isSupported: boolean;
  readonly toggleFullscreen: () => Promise<void>;
  readonly exitFullscreen: () => Promise<void>;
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

  useEffect(() => {
    setIsSupported(getFullscreenSupported());
    setIsFullscreen(getIsFullscreen());

    if (typeof document === "undefined") {
      return undefined;
    }
    const handleFullscreenChange = () => {
      setIsFullscreen(getIsFullscreen());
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
    toggleFullscreen,
    exitFullscreen,
  };
}
