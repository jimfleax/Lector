import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import { Check } from "lucide-react";
import type * as React from "react";
import { cn } from "@/lib/utils.js";

function Checkbox({ className, ...props }: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        "touch-hit peer inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[5px]",
        "border border-[var(--border)] bg-[var(--background)] text-[var(--primary-foreground)]",
        "transition-colors duration-150 outline-none",
        "hover:border-[var(--ns-accent)]/50",
        "data-[state=checked]:border-[var(--ns-accent)] data-[state=checked]:bg-[var(--ns-accent)]",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)]",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="flex items-center justify-center text-current"
      >
        <Check className="size-3" strokeWidth={2.5} />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
