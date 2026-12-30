import type * as React from "react";
import { useLoaderWakeLock } from "@/lib/useLoaderWakeLock.js";
import { cn } from "@/lib/utils.js";

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  useLoaderWakeLock(true);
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
