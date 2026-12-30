import * as DialogPrimitive from "@radix-ui/react-dialog";
import { type CSSProperties, type ReactElement, type ReactNode, useEffect, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover.js";
import { usePortalContainer } from "@/components/ui/portal-container.js";
import { cn } from "@/lib/utils.js";

/**
 * Viewport breakpoint at which reader preference popovers convert to a bottom sheet.
 */
export const MOBILE_READER_SHEET_MEDIA_QUERY = "(max-width: 767px)";

export const RESPONSIVE_READER_SHEET_OVERLAY_CLASS =
  "fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0";

export const RESPONSIVE_READER_SHEET_CONTENT_CLASS =
  "fixed inset-x-0 bottom-0 z-50 flex h-auto max-h-[60dvh] w-full flex-col rounded-t-2xl border-t border-[var(--reader-border)] bg-[var(--reader-canvas,var(--popover))] pb-[env(safe-area-inset-bottom)] text-[var(--reader-ink,var(--popover-foreground))] shadow-2xl outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:duration-200 data-[state=open]:duration-250 data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom";

/**
 * SSR-safe check for whether the current viewport matches the mobile reader sheet breakpoint.
 */
export function isMobileReaderViewport(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(MOBILE_READER_SHEET_MEDIA_QUERY).matches;
}

/**
 * Subscribes to `(max-width: 767px)` changes in an SSR-safe manner.
 */
export function useIsMobileReaderViewport(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(isMobileReaderViewport);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const media = window.matchMedia(MOBILE_READER_SHEET_MEDIA_QUERY);
    setIsMobile(media.matches);

    const onChange = (event: MediaQueryListEvent) => {
      setIsMobile(event.matches);
    };

    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", onChange);
      return () => {
        media.removeEventListener("change", onChange);
      };
    }

    // Legacy Safari < 14 fallback
    media.addListener(onChange);
    return () => {
      media.removeListener(onChange);
    };
  }, []);

  return isMobile;
}

export type ResponsiveReaderPopoverMode = "auto" | "popover" | "sheet";

export interface ResponsiveReaderPopoverProps {
  readonly trigger: ReactElement;
  readonly title: string;
  readonly showTitle?: boolean | undefined;
  readonly children?: ReactNode;
  readonly mode?: ResponsiveReaderPopoverMode | undefined;
  readonly open?: boolean | undefined;
  readonly defaultOpen?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  readonly align?: "start" | "center" | "end" | undefined;
  readonly sideOffset?: number | undefined;
  readonly popoverClassName?: string | undefined;
  readonly sheetClassName?: string | undefined;
  readonly sheetBodyClassName?: string | undefined;
  readonly dataReaderTheme?: string | undefined;
  readonly style?: CSSProperties | undefined;
}

/**
 * Renders a floating Radix Popover on desktop (`>= 768px`) and a full-width,
 * bottom-anchored modal sheet (max 60% viewport height, translucent tap-outside
 * backdrop, Escape dismiss, drag-handle pill, scrollable body) on smaller screens.
 */
export function ResponsiveReaderPopover({
  trigger,
  title,
  showTitle = false,
  children,
  mode = "auto",
  open,
  defaultOpen,
  onOpenChange,
  align = "end",
  sideOffset = 8,
  popoverClassName,
  sheetClassName,
  sheetBodyClassName,
  dataReaderTheme,
  style,
}: ResponsiveReaderPopoverProps) {
  const isMobileViewport = useIsMobileReaderViewport();
  const portalContainer = usePortalContainer();
  const useSheet = mode === "sheet" || (mode === "auto" && isMobileViewport);

  if (useSheet) {
    return (
      <DialogPrimitive.Root open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
        <DialogPrimitive.Trigger asChild data-slot="reader-bottom-sheet-trigger">
          {trigger}
        </DialogPrimitive.Trigger>
        <DialogPrimitive.Portal container={portalContainer}>
          <DialogPrimitive.Overlay
            data-slot="reader-bottom-sheet-overlay"
            className={RESPONSIVE_READER_SHEET_OVERLAY_CLASS}
            onClick={() => onOpenChange?.(false)}
          />
          <DialogPrimitive.Content
            data-slot="reader-bottom-sheet-content"
            data-reader-theme={dataReaderTheme}
            style={style}
            aria-label={title}
            className={cn(RESPONSIVE_READER_SHEET_CONTENT_CLASS, sheetClassName)}
          >
            <div className="flex shrink-0 justify-center pt-2.5 pb-1.5" aria-hidden="true">
              <div className="h-1 w-10 rounded-full bg-[var(--reader-muted,var(--muted-foreground))]/35" />
            </div>
            {showTitle ? (
              <div className="shrink-0 px-4 pb-2">
                <DialogPrimitive.Title className="m-0 font-display text-[1.0625rem] font-medium text-[var(--reader-ink,var(--foreground))]">
                  {title}
                </DialogPrimitive.Title>
              </div>
            ) : (
              <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
            )}
            <div
              data-slot="reader-bottom-sheet-body"
              className={cn(
                "min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 pt-1 pb-4",
                sheetBodyClassName,
              )}
            >
              {children}
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    );
  }

  return (
    <Popover open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align={align}
        sideOffset={sideOffset}
        data-reader-theme={dataReaderTheme}
        style={style}
        aria-label={title}
        className={popoverClassName}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}
