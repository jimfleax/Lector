import type * as React from "react";
import { cn } from "@/lib/utils.js";

function Input({ className, type = "text", ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "flex h-9 sm:h-9.5 w-full min-w-0 rounded-[12px] bg-[var(--surface-soft)] px-3 sm:px-3.5 py-1.5 sm:py-2",
        "font-sans text-[0.875rem] pointer-coarse:text-base text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]",
        "border border-transparent outline-none transition-[background-color,border-color,box-shadow] duration-150",
        "hover:bg-[var(--surface-hover)]",
        "focus-visible:border-[var(--ns-accent)]/40 focus-visible:bg-[var(--background)] focus-visible:ring-2 focus-visible:ring-[var(--ns-accent)]/25",
        "disabled:cursor-not-allowed disabled:opacity-50",
        "file:border-0 file:bg-transparent file:text-[0.8125rem] file:font-medium",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
