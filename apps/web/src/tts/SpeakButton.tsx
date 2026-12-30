import { Square, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip.js";
import { cn } from "@/lib/utils.js";

export interface SpeakButtonProps {
  readonly speaking: boolean;
  readonly disabled?: boolean | undefined;
  readonly label?: string | undefined;
  readonly stopLabel?: string | undefined;
  readonly tooltipSide?: "top" | "bottom" | "left" | "right" | undefined;
  readonly onClick: () => void;
  readonly className?: string | undefined;
}

/**
 * Compact, tactile speaker icon button shared by SelectionPopover and
 * ReaderLookupSidebar. Renders subtle animated equalizer bars while speaking.
 */
export function SpeakButton({
  speaking,
  disabled = false,
  label = "Listen",
  stopLabel = "Stop listening",
  tooltipSide = "top",
  onClick,
  className,
}: SpeakButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={disabled}
          aria-label={speaking ? stopLabel : label}
          aria-pressed={speaking}
          onClick={onClick}
          className={cn(
            "group relative size-7 shrink-0 rounded-full transition-colors pointer-coarse:size-9",
            speaking
              ? "bg-[var(--reader-accent-soft,var(--surface-hover))] text-[var(--reader-accent,var(--ns-accent))]"
              : "text-[var(--reader-muted,var(--muted-foreground))] hover:bg-[var(--reader-surface,var(--surface-hover))] hover:text-[var(--reader-accent,var(--ns-accent))]",
            className,
          )}
        >
          {speaking ? (
            <>
              <span
                aria-hidden="true"
                className="inline-flex h-3 items-end gap-[2px] group-hover:hidden"
              >
                <span className="lector-eq-bar h-2 w-[2px] rounded-full bg-current" />
                <span className="lector-eq-bar lector-eq-bar-2 h-3 w-[2px] rounded-full bg-current" />
                <span className="lector-eq-bar lector-eq-bar-3 h-1.5 w-[2px] rounded-full bg-current" />
              </span>
              <Square
                aria-hidden="true"
                className="hidden size-3 fill-current group-hover:block"
                strokeWidth={2}
              />
            </>
          ) : (
            <Volume2 aria-hidden="true" className="size-3.5" strokeWidth={1.85} />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side={tooltipSide}>{speaking ? stopLabel : label}</TooltipContent>
    </Tooltip>
  );
}
