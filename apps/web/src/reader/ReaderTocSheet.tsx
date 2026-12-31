import type { ReaderAnchor, TocItem } from "@lector/reader-core";
import { memo } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet.js";
import type { ReaderThemeCssProperties } from "../theme/reader-theme-types.js";

export interface ReaderTocSheetProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly toc: readonly TocItem[];
  readonly currentProgress: number;
  readonly themeVars?: ReaderThemeCssProperties | undefined;
  readonly onSelectItem: (anchor: ReaderAnchor, estimatedProgress: number, label: string) => void;
}

export const ReaderTocSheet = memo(function ReaderTocSheet({
  open,
  onOpenChange,
  toc,
  currentProgress,
  themeVars,
  onSelectItem,
}: ReaderTocSheetProps) {
  const total = toc.length;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="left"
        style={themeVars}
        className="w-[min(360px,92vw)] overflow-y-auto border-r border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[var(--reader-ink)]"
      >
        <SheetHeader>
          <SheetTitle className="font-display text-[var(--reader-ink)]">
            Table of contents
          </SheetTitle>
        </SheetHeader>
        <nav aria-label="Table of contents" className="mt-4">
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
            {toc.map((item, idx) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => {
                    const est = total > 1 ? idx / (total - 1) : currentProgress;
                    onSelectItem(item.anchor, est, item.label);
                    onOpenChange(false);
                  }}
                  className="w-full cursor-pointer rounded-[10px] border-0 bg-transparent px-2.5 py-2 text-left font-sans text-[0.875rem] text-[var(--reader-ink)] transition-colors hover:bg-[var(--reader-surface)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--reader-accent)] sm:px-3"
                >
                  {item.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      </SheetContent>
    </Sheet>
  );
});
