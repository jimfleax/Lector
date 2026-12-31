import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import type { ReaderThemeCssProperties } from "../theme/reader-theme-types.js";

export interface ScreenAwakePromptDialogProps {
  readonly open: boolean;
  readonly onRespond: (keepAwake: boolean) => void;
  readonly themeVars?: ReaderThemeCssProperties | undefined;
}

export interface ScreenAwakePromptContentProps {
  readonly onRespond: (keepAwake: boolean) => void;
  readonly inDialog?: boolean | undefined;
}

const PROMPT_TITLE = "Keep screen on while reading?";
const PROMPT_DESCRIPTION =
  "Lector can stop your screen from dimming while you’re reading. You can change this anytime in display settings.";
const PROMPT_NOTE = "It pauses automatically if you step away or your battery runs low.";

export function ScreenAwakePromptContent({
  onRespond,
  inDialog = false,
}: ScreenAwakePromptContentProps) {
  return (
    <div className="flex flex-col gap-4 font-sans text-[var(--reader-ink)]">
      {inDialog ? (
        <DialogHeader>
          <DialogTitle className="font-display text-[var(--reader-ink)]">
            {PROMPT_TITLE}
          </DialogTitle>
          <DialogDescription className="text-[var(--reader-muted)]">
            {PROMPT_DESCRIPTION}
          </DialogDescription>
        </DialogHeader>
      ) : (
        <div className="flex flex-col gap-1.5 pr-8 text-left">
          <h2 className="m-0 font-display text-[1.5rem] leading-tight font-medium text-[var(--reader-ink)]">
            {PROMPT_TITLE}
          </h2>
          <p className="m-0 text-[0.875rem] leading-relaxed text-[var(--reader-muted)]">
            {PROMPT_DESCRIPTION}
          </p>
        </div>
      )}

      <p className="m-0 text-[0.8125rem] leading-relaxed text-[var(--reader-muted)]">
        {PROMPT_NOTE}
      </p>

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={() => onRespond(false)}
          className="border-[var(--reader-border)] text-[var(--reader-ink)] hover:bg-[var(--reader-surface)]"
        >
          Let screen sleep
        </Button>
        <Button
          type="button"
          onClick={() => onRespond(true)}
          className="bg-[var(--reader-accent)] text-[var(--reader-canvas)] hover:opacity-90"
        >
          Keep screen on
        </Button>
      </DialogFooter>
    </div>
  );
}

export function ScreenAwakePromptDialog({
  open,
  onRespond,
  themeVars,
}: ScreenAwakePromptDialogProps) {
  const respondedRef = useRef(false);

  useEffect(() => {
    if (open) {
      respondedRef.current = false;
    }
  }, [open]);

  const handleRespond = (keepAwake: boolean) => {
    if (respondedRef.current) {
      return;
    }
    respondedRef.current = true;
    onRespond(keepAwake);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          handleRespond(false);
        }
      }}
    >
      <DialogContent
        data-slot="screen-awake-prompt-dialog"
        style={themeVars}
        className="max-w-md border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[var(--reader-ink)]"
      >
        <ScreenAwakePromptContent inDialog onRespond={handleRespond} />
      </DialogContent>
    </Dialog>
  );
}
