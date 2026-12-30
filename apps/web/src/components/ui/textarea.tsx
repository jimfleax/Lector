import type * as React from "react";
import { cn } from "@/lib/utils.js";

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex min-h-20 w-full min-w-0 rounded-[12px] bg-[var(--surface-soft)] px-3 sm:px-3.5 py-2 sm:py-2.5",
        "font-sans text-[0.875rem] pointer-coarse:text-base leading-relaxed text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]",
        "border border-transparent outline-none transition-[background-color,border-color,box-shadow] duration-150",
        "hover:bg-[var(--surface-hover)]",
        "focus-visible:border-[var(--ns-accent)]/40 focus-visible:bg-[var(--background)] focus-visible:ring-2 focus-visible:ring-[var(--ns-accent)]/25",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
