import type * as React from "react";
import { cn } from "@/lib/utils.js";

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn("animate-pulse rounded-[12px] bg-[var(--surface-hover)]", className)}
      {...props}
    />
  );
}

export { Skeleton };
