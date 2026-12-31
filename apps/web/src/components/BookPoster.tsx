import { useState } from "react";
import { getBookMonogram, getBookPosterPalette } from "../home/home-helpers.js";

export interface BookPosterProps {
  readonly title: string;
  readonly coverUrl?: string | null;
  readonly size?: "xs" | "sm" | "md";
}

export function BookPoster({ title, coverUrl = null, size = "md" }: BookPosterProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const dimensions =
    size === "xs"
      ? "h-[28px] w-[20px] rounded-[4px]"
      : size === "sm"
        ? "h-[40px] w-[28px] rounded-[5px]"
        : "h-[56px] w-[40px] rounded-[6px]";
  const monogramClass =
    size === "xs"
      ? "text-[0.625rem] font-medium leading-none"
      : size === "sm"
        ? "text-[0.8rem] font-medium tracking-[0.02em] leading-none"
        : "text-[1.0625rem] font-medium tracking-[0.02em] leading-none";

  if (coverUrl && coverUrl !== failedUrl) {
    return (
      <img
        src={coverUrl}
        alt=""
        aria-hidden="true"
        loading="lazy"
        decoding="async"
        onError={() => setFailedUrl(coverUrl)}
        className={`lector-book-poster shrink-0 bg-[var(--surface-soft)] object-cover shadow-[inset_0_0_0_1px_rgba(0,0,0,0.06)] ${dimensions}`}
      />
    );
  }

  const palette = getBookPosterPalette(title);
  const monogram = getBookMonogram(title);

  return (
    <div
      aria-hidden="true"
      className={`lector-book-poster flex shrink-0 items-center justify-center select-none ${dimensions}`}
      style={{
        backgroundColor: palette.bg,
        color: palette.fg,
      }}
    >
      <span className={monogramClass} style={{ fontFamily: "var(--font-serif)" }}>
        {monogram}
      </span>
    </div>
  );
}
