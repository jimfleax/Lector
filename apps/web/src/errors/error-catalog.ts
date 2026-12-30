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
    documentTitle: "Page not found — Lector",
    heading: "This page isn’t on the shelf",
    description:
      "We couldn’t find that page. It may have moved, or the link might have a typo.",
    tone: "accent",
    isAlert: false,
  },
  "401": {
    code: "401",
    displayCode: "401",
    documentTitle: "Sign in required — Lector",
    heading: "Your reading session ended",
    description:
      "Sign in again to pick up where you left off. Any books and notes already saved on this device are safe.",
    note: "You’re signed out automatically from time to time to keep your library private.",
    tone: "accent",
    isAlert: true,
  },
  "403": {
    code: "403",
    displayCode: "403",
    documentTitle: "Access denied — Lector",
    heading: "This shelf is closed",
    description:
      "You don’t have access to this page with your current account. Try going home or switching accounts.",
    tone: "destructive",
    isAlert: true,
  },
  "500": {
    code: "500",
    displayCode: "500",
    documentTitle: "Something went wrong — Lector",
    heading: "Something went awry",
    description:
      "Something interrupted this page. Nothing in your library was lost — try refreshing or head back home.",
    note: "If this keeps happening, check your internet connection and try again in a moment.",
    tone: "destructive",
    isAlert: true,
  },
  "503": {
    code: "503",
    displayCode: "503",
    documentTitle: "Temporarily unavailable — Lector",
    heading: "Taking a brief pause",
    description: "Lector is temporarily unavailable right now. Please try again in a few moments.",
    note: "Books saved on this device remain readable offline.",
    tone: "warning",
    isAlert: true,
  },
  offline: {
    code: "offline",
    displayCode: "Offline",
    documentTitle: "Offline — Lector",
    heading: "You appear to be offline",
    description:
      "Lector couldn’t connect right now. Check your internet to sync your progress, or keep reading books saved on this device.",
    note: "Highlights and reading positions made offline are saved on this device until you reconnect.",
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
