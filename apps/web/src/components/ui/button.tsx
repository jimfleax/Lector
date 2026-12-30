import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "@/lib/utils.js";

const buttonVariants = cva(
  [
    "inline-flex shrink-0 items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap rounded-[12px]",
    "font-sans text-[0.8125rem] sm:text-[0.875rem] font-medium tabular-nums select-none",
    "transition-[background-color,color,border-color,opacity,transform] duration-150",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)]",
    "disabled:pointer-events-none disabled:opacity-50",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  ].join(" "),
  {
    variants: {
      variant: {
        default:
          "bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-92 active:scale-[0.99]",
        secondary:
          "bg-[var(--surface-soft)] text-[var(--foreground)] hover:bg-[var(--surface-hover)]",
        ghost:
          "bg-transparent text-[var(--foreground)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]",
        destructive: "bg-[var(--destructive)] text-white hover:opacity-92 dark:text-[#0b101b]",
        outline:
          "border border-[var(--border)] bg-transparent text-[var(--foreground)] hover:bg-[var(--surface-soft)]",
        link: "rounded-sm bg-transparent px-0 text-[var(--ns-accent)] underline-offset-4 hover:underline",
      },
      size: {
        sm: "h-7.5 sm:h-8 px-2.5 sm:px-3 text-[0.75rem] sm:text-[0.8125rem] touch-hit",
        default: "h-9 sm:h-9.5 px-3 sm:px-4 touch-hit",
        lg: "h-10 sm:h-11 px-4 sm:px-5 text-[0.875rem] sm:text-[0.9375rem] touch-hit",
        icon: "size-9 p-0 touch-hit",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

type ButtonProps = React.ComponentProps<"button"> & VariantProps<typeof buttonVariants>;

function Button({ className, variant, size, type = "button", ...props }: ButtonProps) {
  return (
    <button
      data-slot="button"
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export { Button, buttonVariants, type ButtonProps };
