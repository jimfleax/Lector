import type { HighlightColor } from "@lector/contracts";

export type SelectableHighlightColor = Exclude<HighlightColor, "none">;

export const SELECTABLE_HIGHLIGHT_COLORS: readonly SelectableHighlightColor[] = [
  "yellow",
  "green",
  "blue",
  "pink",
  "purple",
];

export const HIGHLIGHT_COLOR_STYLES: Record<
  SelectableHighlightColor,
  { readonly dot: string; readonly quoteBorder: string; readonly ring: string }
> = {
  yellow: {
    dot: "bg-amber-400 dark:bg-amber-300",
    quoteBorder: "border-l-amber-400/75 dark:border-l-amber-300/65",
    ring: "hover:ring-amber-400/40 dark:hover:ring-amber-300/40",
  },
  green: {
    dot: "bg-emerald-500 dark:bg-emerald-400",
    quoteBorder: "border-l-emerald-500/70 dark:border-l-emerald-400/65",
    ring: "hover:ring-emerald-500/35 dark:hover:ring-emerald-400/35",
  },
  blue: {
    dot: "bg-sky-500 dark:bg-sky-400",
    quoteBorder: "border-l-sky-500/70 dark:border-l-sky-400/65",
    ring: "hover:ring-sky-500/35 dark:hover:ring-sky-400/35",
  },
  pink: {
    dot: "bg-rose-400 dark:bg-rose-300",
    quoteBorder: "border-l-rose-400/75 dark:border-l-rose-300/65",
    ring: "hover:ring-rose-400/40 dark:hover:ring-rose-300/40",
  },
  purple: {
    dot: "bg-violet-500 dark:bg-violet-400",
    quoteBorder: "border-l-violet-500/70 dark:border-l-violet-400/65",
    ring: "hover:ring-violet-500/35 dark:hover:ring-violet-400/35",
  },
};
