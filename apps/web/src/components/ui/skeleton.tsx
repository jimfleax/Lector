import type * as React from "react";
import { useLoaderWakeLock } from "@/lib/useLoaderWakeLock.js";
import { cn } from "@/lib/utils.js";

export interface SkeletonProps extends React.ComponentProps<"div"> {
  readonly wakeLock?: boolean;
}

function Skeleton({ className, wakeLock = false, ...props }: SkeletonProps) {
  useLoaderWakeLock(wakeLock);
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
