import { getBookMonogram, getBookPosterPalette } from "./home-helpers.js";

export interface BookPosterProps {
  readonly title: string;
  readonly coverUrl?: string | null;
  readonly size?: "sm" | "md";
}

export function BookPoster({ title, coverUrl = null, size = "md" }: BookPosterProps) {
  const dimensions =
    size === "sm" ? "h-[40px] w-[28px] rounded-[5px]" : "h-[56px] w-[40px] rounded-[6px]";
  const monogramClass =
    size === "sm"
      ? "text-[0.8rem] font-medium tracking-[0.02em] leading-none"
      : "text-[1.0625rem] font-medium tracking-[0.02em] leading-none";

  if (coverUrl) {
    return (
      <img
        src={coverUrl}
        alt=""
        aria-hidden="true"
        className={`lector-book-poster shrink-0 object-cover ${dimensions}`}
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
