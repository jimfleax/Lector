import * as ToggleGroupPrimitive from "@radix-ui/react-toggle-group";
import type * as React from "react";
import { cn } from "@/lib/utils.js";

function ToggleGroup({
  className,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Root>) {
  return (
    <ToggleGroupPrimitive.Root
      data-slot="toggle-group"
      className={cn(
        "inline-flex w-fit max-w-full flex-wrap items-center gap-1 rounded-[12px] bg-[var(--surface-soft)] p-1",
        className,
      )}
      {...props}
    />
  );
}

function ToggleGroupItem({
  className,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Item>) {
  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      className={cn(
        "touch-hit inline-flex cursor-pointer items-center justify-center gap-1 sm:gap-1.5 whitespace-nowrap rounded-[9px] border-0 px-2.5 sm:px-3 py-1",
        "bg-transparent font-sans text-[0.75rem] sm:text-[0.8125rem] font-medium text-[var(--muted-foreground)]",
        "transition-colors duration-150 select-none",
        "hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]",
        "data-[state=on]:bg-[var(--sidebar-active)] data-[state=on]:text-[var(--sidebar-active-fg)]",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)]",
        "disabled:pointer-events-none disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export { ToggleGroup, ToggleGroupItem };
