import { type AnchorHTMLAttributes, type MouseEvent, useSyncExternalStore } from "react";
import {
  type RouteState,
  formatRouteHref,
  getRouteSnapshot,
  getServerRouteSnapshot,
  navigateToRouteState,
  subscribeRouteChange,
} from "./router.js";

/** Subscribe to the current `RouteState` as a single source of truth via React 19 `useSyncExternalStore`. */
export function useRoute(): RouteState {
  return useSyncExternalStore(
    subscribeRouteChange,
    () => getRouteSnapshot(),
    getServerRouteSnapshot,
  );
}

export interface AppLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  readonly to: RouteState;
  readonly replace?: boolean;
  readonly preserveSearch?: boolean;
}

/**
 * Accessible SPA anchor that uses real `href` values (`/privacy`, `/library`, `/books/<id>` — or
 * `#/...` on Electron `file:`), intercepts unmodified left-clicks for History API navigation,
 * and preserves native Cmd/Ctrl+click, middle-click, and copy-link behavior.
 */
export function AppLink({
  to,
  replace = false,
  preserveSearch = false,
  onClick,
  target,
  ...rest
}: AppLinkProps) {
  const href = formatRouteHref(to);

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      (target !== undefined && target !== "_self")
    ) {
      return;
    }
    event.preventDefault();
    navigateToRouteState(to, { replace, preserveSearch });
  };

  return <a href={href} target={target} onClick={handleClick} {...rest} />;
}
