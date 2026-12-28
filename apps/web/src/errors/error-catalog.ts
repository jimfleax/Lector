import type { ErrorRouteCode } from "@/router.js";

export type ErrorTone = "accent" | "warning" | "destructive" | "neutral";

export interface ErrorPageMeta {
  readonly code: ErrorRouteCode;
  readonly displayCode: string;
  readonly documentTitle: string;
  readonly heading: string;
  readonly description: string;
  readonly note?: string;
  readonly tone: ErrorTone;
  readonly isAlert: boolean;
}

export const ERROR_PAGE_CATALOG: Readonly<Record<ErrorRouteCode, ErrorPageMeta>> = {
  "404": {
    code: "404",
    displayCode: "404",
    documentTitle: "404 Page not found — Lector",
    heading: "This page isn’t on the shelf",
    description:
      "The address you opened doesn’t match a page in Lector. It may have moved, or the link might have a typo.",
    tone: "accent",
    isAlert: false,
  },
  "401": {
    code: "401",
    displayCode: "401",
    documentTitle: "401 Sign in required — Lector",
    heading: "Your reading session ended",
    description:
      "Sign in again to pick up where you left off. Any books and notes already cached on this device remain safe.",
    note: "Sessions expire automatically to keep your library private.",
    tone: "accent",
    isAlert: true,
  },
  "403": {
    code: "403",
    displayCode: "403",
    documentTitle: "403 Access denied — Lector",
    heading: "This shelf is closed",
    description:
      "You don’t have permission to open this page or resource with the current account. Try returning home or switching accounts.",
    tone: "destructive",
    isAlert: true,
  },
  "500": {
    code: "500",
    displayCode: "500",
    documentTitle: "500 Unexpected error — Lector",
    heading: "Something went awry",
    description:
      "An unexpected error interrupted this page. Nothing in your library was lost — try refreshing or head back home.",
    note: "If this keeps happening, check your connection and try again in a moment.",
    tone: "destructive",
    isAlert: true,
  },
  "503": {
    code: "503",
    displayCode: "503",
    documentTitle: "503 Temporarily unavailable — Lector",
    heading: "Taking a brief pause",
    description:
      "Lector’s servers are temporarily unavailable right now. Please try again in a few moments.",
    note: "Books saved locally on this device remain readable offline.",
    tone: "warning",
    isAlert: true,
  },
  offline: {
    code: "offline",
    displayCode: "Offline",
    documentTitle: "Offline — Lector",
    heading: "You appear to be offline",
    description:
      "Lector couldn’t reach the network right now. Reconnect to sync your progress, or keep reading books saved on this device.",
    note: "Highlights and reading positions made offline are kept locally until you reconnect.",
    tone: "warning",
    isAlert: true,
  },
};

/**
 * Map a numeric HTTP status code to the nearest Lector error route code.
 * Defaults unexpected 5xx statuses to `"500"` and unknown values to `"500"`.
 */
export function errorRouteFromStatus(status: number): ErrorRouteCode {
  if (status === 401) return "401";
  if (status === 403) return "403";
  if (status === 404) return "404";
  if (status === 503 || status === 502 || status === 504) return "503";
  return "500";
}

export function getErrorPageMeta(code: ErrorRouteCode): ErrorPageMeta {
  return ERROR_PAGE_CATALOG[code];
}
