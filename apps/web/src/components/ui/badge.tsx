import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "@/lib/utils.js";

const badgeVariants = cva(
  [
    "inline-flex w-fit shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full",
    "px-2.5 py-0.5 font-sans text-[0.75rem] font-medium tabular-nums select-none",
    "transition-colors",
    "[&_svg]:pointer-events-none [&_svg]:size-3",
  ].join(" "),
  {
    variants: {
      variant: {
        neutral: "bg-[var(--surface-soft)] text-[var(--muted-foreground)]",
        accent: "bg-[var(--sidebar-active)] text-[var(--sidebar-active-fg)]",
        success: "bg-[var(--success-soft)] text-[var(--success)]",
        warning: "bg-[var(--warning-soft)] text-[var(--warning)]",
        destructive: "bg-[var(--destructive-soft)] text-[var(--destructive)]",
      },
    },
    defaultVariants: {
      variant: "neutral",
    },
  },
);

type BadgeProps = React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>;

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export { Badge, badgeVariants, type BadgeProps };
