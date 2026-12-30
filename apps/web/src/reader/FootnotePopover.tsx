import type {
  ReaderAnchor,
  ReaderReferenceKind,
  ReaderReferencePreview,
} from "@lector/reader-core";
import { ArrowUpRight, X } from "lucide-react";
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../components/ui/button.js";
import { clampPopoverPosition } from "./footnote-detector.js";

export interface FootnotePopoverProps {
  readonly reference: ReaderReferencePreview;
  readonly onGoTo: (anchor: ReaderAnchor) => void;
  readonly onClose: () => void;
  readonly themeVars?: CSSProperties | undefined;
}

const DEFAULT_POPOVER_WIDTH = 320;
const DEFAULT_POPOVER_HEIGHT = 180;

function formatKindLabel(kind?: ReaderReferenceKind): string {
  switch (kind) {
    case "endnote":
      return "Endnote";
    case "citation":
      return "Citation";
    case "backlink":
      return "Backlink";
    case "reference":
      return "Reference";
    default:
      return "Footnote";
  }
}

export function FootnotePopover(props: FootnotePopoverProps) {
  const { reference, onGoTo, onClose, themeVars } = props;
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({
    width: DEFAULT_POPOVER_WIDTH,
    height: DEFAULT_POPOVER_HEIGHT,
  });
  const [viewport, setViewport] = useState(() =>
    typeof window !== "undefined"
      ? { width: window.innerWidth, height: window.innerHeight }
      : { width: 1024, height: 768 },
  );

  useLayoutEffect(() => {
    const el = popoverRef.current;
    if (!el || typeof el.getBoundingClientRect !== "function") {
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setSize({ width: rect.width, height: rect.height });
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const handleResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener("resize", handleResize, { passive: true });
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    popoverRef.current?.focus({ preventScroll: true });
    return () => {
      previousFocus?.focus?.({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (popoverRef.current && target && popoverRef.current.contains(target)) {
        return;
      }
      onClose();
    };
    const handleIframePointerDown = () => {
      onClose();
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("lector-reader-iframe-pointerdown", handleIframePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("lector-reader-iframe-pointerdown", handleIframePointerDown);
    };
  }, [onClose]);

  const position = clampPopoverPosition(reference.rect, viewport, size);
  const kindLabel = formatKindLabel(reference.kind);

  return (
    <div
      ref={popoverRef}
      tabIndex={-1}
      role="dialog"
      aria-label={`${kindLabel}: ${reference.label}`}
      data-testid="footnote-popover"
      data-placement={position.placement}
      style={{
        ...themeVars,
        position: "fixed",
        top: `${position.top}px`,
        left: `${position.left}px`,
        maxWidth: "min(360px, calc(100vw - 24px))",
        width: "min(320px, calc(100vw - 24px))",
        zIndex: 60,
      }}
      className="rounded-xl border border-[var(--reader-border)] bg-[var(--reader-canvas)] p-3.5 text-[var(--reader-ink)] shadow-lg backdrop-blur-sm"
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 rounded-md bg-[var(--reader-surface)] px-1.5 py-0.5 font-sans text-[11px] font-medium uppercase tracking-wide text-[var(--reader-muted)]">
            {kindLabel}
          </span>
          <span className="truncate font-sans text-xs font-semibold text-[var(--reader-ink)]">
            {reference.label}
          </span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Close reference preview"
          onClick={onClose}
          className="h-6 w-6 shrink-0 rounded-md text-[var(--reader-muted)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)]"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </div>

      <p
        data-testid="footnote-popover-snippet"
        className="m-0 max-h-44 overflow-y-auto break-words font-sans text-[13px] leading-relaxed text-[var(--reader-ink)]"
      >
        {reference.snippet || "No preview text available for this reference."}
      </p>

      {reference.targetAnchor !== undefined && (
        <div className="mt-3 flex justify-end border-t border-[var(--reader-border)] pt-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="footnote-popover-goto"
            onClick={() => {
              if (reference.targetAnchor) {
                onGoTo(reference.targetAnchor);
              }
            }}
            className="h-7 gap-1 rounded-md px-2 font-sans text-xs font-medium text-[var(--reader-accent)] hover:bg-[var(--reader-surface)]"
          >
            Go to location
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      )}
    </div>
  );
}
