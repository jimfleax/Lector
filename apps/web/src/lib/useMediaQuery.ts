import { useCallback, useSyncExternalStore } from "react";

type LegacyMediaQueryList = MediaQueryList & {
  addListener?: (listener: (event: MediaQueryListEvent) => void) => void;
  removeListener?: (listener: (event: MediaQueryListEvent) => void) => void;
};

function getMatchMedia(query: string): LegacyMediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return null;
  }
  return window.matchMedia(query) as LegacyMediaQueryList;
}

/**
 * SSR-safe media query hook with legacy Safari (<14) `addListener`/`removeListener` fallback.
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const mediaQueryList = getMatchMedia(query);
      if (!mediaQueryList) {
        return () => {};
      }
      if (typeof mediaQueryList.addEventListener === "function") {
        mediaQueryList.addEventListener("change", onStoreChange);
        return () => {
          mediaQueryList.removeEventListener("change", onStoreChange);
        };
      }
      if (typeof mediaQueryList.addListener === "function") {
        mediaQueryList.addListener(onStoreChange);
        return () => {
          mediaQueryList.removeListener?.(onStoreChange);
        };
      }
      return () => {};
    },
    [query],
  );

  const getSnapshot = useCallback((): boolean => {
    const mediaQueryList = getMatchMedia(query);
    return mediaQueryList ? mediaQueryList.matches : false;
  }, [query]);

  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
