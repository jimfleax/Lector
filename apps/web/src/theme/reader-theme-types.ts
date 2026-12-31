import type * as React from "react";

export type ReaderThemeCssProperties = React.CSSProperties & {
  "--reader-canvas": string;
  "--reader-ink": string;
  "--reader-surface": string;
  "--reader-muted": string;
  "--reader-accent": string;
  "--reader-accent-soft": string;
  "--reader-accent-ring": string;
  "--reader-border": string;
};
