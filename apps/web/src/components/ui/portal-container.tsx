import { createContext, type ReactNode, useContext } from "react";

const PortalContainerContext = createContext<HTMLElement | null | undefined>(undefined);

export interface PortalContainerProviderProps {
  readonly container: HTMLElement | null | undefined;
  readonly children?: ReactNode;
}

export function PortalContainerProvider({ container, children }: PortalContainerProviderProps) {
  return (
    <PortalContainerContext.Provider value={container}>{children}</PortalContainerContext.Provider>
  );
}

/**
 * Returns the active portal mount container override (for example, the reader
 * root element while in Fullscreen API top-layer mode), or `undefined` to fall
 * back to `document.body`.
 */
export function usePortalContainer(): HTMLElement | undefined {
  const container = useContext(PortalContainerContext);
  return container ?? undefined;
}
