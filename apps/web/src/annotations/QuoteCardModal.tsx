import { Check, Copy, Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.js";
import { cn } from "../lib/utils.js";
import {
  copyQuoteCardPngToClipboard,
  downloadQuoteCardPng,
  QUOTE_CARD_HEIGHT,
  QUOTE_CARD_THEME_LIST,
  QUOTE_CARD_WIDTH,
  type QuoteCardPayload,
  type QuoteCardThemeId,
  renderQuoteCardToCanvas,
} from "./quote-card-renderer.js";

export interface QuoteCardModalProps {
  readonly open: boolean;
  readonly payload: QuoteCardPayload | null;
  readonly initialTheme?: QuoteCardThemeId | undefined;
  readonly onOpenChange: (open: boolean) => void;
}

export function QuoteCardModal(props: QuoteCardModalProps) {
  const { open, payload, initialTheme = "paper", onOpenChange } = props;
  const [themeId, setThemeId] = useState<QuoteCardThemeId>(initialTheme);
  const [busyAction, setBusyAction] = useState<"download" | "copy" | null>(null);
  const [copied, setCopied] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (open) {
      setThemeId(initialTheme);
      setCopied(false);
      setStatusError(null);
    }
  }, [open, initialTheme]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!open || !payload || !canvasRef.current) {
      return;
    }
    try {
      renderQuoteCardToCanvas(canvasRef.current, payload, themeId);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : "Could not render quote card preview.");
    }
  }, [open, payload, themeId]);

  const handleDownload = async () => {
    if (!payload || busyAction !== null) {
      return;
    }
    setBusyAction("download");
    setStatusError(null);
    const result = await downloadQuoteCardPng(payload, themeId);
    setBusyAction(null);
    if (!result.ok) {
      setStatusError(result.error ?? "Could not download quote card image.");
    }
  };

  const handleCopy = async () => {
    if (!payload || busyAction !== null) {
      return;
    }
    setBusyAction("copy");
    setStatusError(null);
    const result = await copyQuoteCardPngToClipboard(payload, themeId);
    setBusyAction(null);
    if (!result.ok) {
      setCopied(false);
      setStatusError(result.error ?? "Could not copy image to clipboard.");
      return;
    }
    setCopied(true);
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => {
      setCopied(false);
    }, 2000);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Share quote card</DialogTitle>
          <DialogDescription>
            Export this passage as a 4:5 image for sharing or saving.
          </DialogDescription>
        </DialogHeader>

        {payload !== null && (
          <div className="flex flex-col gap-4">
            <div className="mx-auto flex w-full max-w-[320px] items-center justify-center overflow-hidden rounded-[12px] border border-[var(--border)] bg-[var(--surface-soft)] shadow-sm">
              <canvas
                ref={canvasRef}
                width={QUOTE_CARD_WIDTH}
                height={QUOTE_CARD_HEIGHT}
                role="img"
                aria-label="Quote card preview"
                className="block h-auto w-full"
              />
            </div>

            <fieldset
              aria-label="Quote card theme"
              className="m-0 flex flex-wrap items-center justify-center gap-2 border-0 p-0"
            >
              {QUOTE_CARD_THEME_LIST.map((theme) => {
                const selected = theme.id === themeId;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setThemeId(theme.id);
                      setStatusError(null);
                    }}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-2 rounded-full border px-3.5 py-1.5 font-sans text-[0.8125rem] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)]",
                      selected
                        ? "border-[var(--foreground)] bg-[var(--surface-hover)] text-[var(--foreground)]"
                        : "border-[var(--border)] bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-soft)] hover:text-[var(--foreground)]",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className="size-3.5 rounded-full border"
                      style={{
                        backgroundColor: theme.background,
                        borderColor: theme.swatchBorder,
                      }}
                    />
                    {theme.label}
                  </button>
                );
              })}
            </fieldset>

            {statusError !== null && (
              <div
                role="alert"
                className="rounded-[10px] bg-[var(--destructive-soft)] px-3 py-2 text-[0.8125rem] leading-snug text-[var(--destructive)]"
              >
                {statusError}
              </div>
            )}

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="secondary"
                disabled={busyAction !== null}
                onClick={() => void handleCopy()}
              >
                {copied ? (
                  <>
                    <Check aria-hidden="true" className="size-4" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy aria-hidden="true" className="size-4" />
                    Copy image
                  </>
                )}
              </Button>
              <Button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleDownload()}
              >
                <Download aria-hidden="true" className="size-4" />
                Download PNG
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
