import { useSyncExternalStore } from "react";

const noopSubscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

/**
 * Shared hydration guard hook. Returns `false` during SSR/initial hydration
 * and `true` once mounted on the client without triggering a follow-up effect render.
 */
export function useIsClient(): boolean {
  return useSyncExternalStore(noopSubscribe, getClientSnapshot, getServerSnapshot);
}
