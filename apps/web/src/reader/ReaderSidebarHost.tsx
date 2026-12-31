import { AnimatePresence, motion } from "motion/react";
import { type ReactNode, memo } from "react";
import { NEO_SWISS_EASE } from "@/components/ui/motion-primitives.js";
import { Sheet, SheetContent } from "@/components/ui/sheet.js";
import {
  ReaderLookupSidebar,
  type ReaderLookupState,
  type ReaderSidebarTab,
} from "./ReaderLookupSidebar.js";
import type { ReaderThemeCssProperties } from "../theme/reader-theme-types.js";

export interface ReaderSidebarHostProps {
  readonly open: boolean;
  readonly isDesktopViewport: boolean;
  readonly activeTab: ReaderSidebarTab;
  readonly onChangeTab: (tab: ReaderSidebarTab) => void;
  readonly onClose: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly showLookupTab: boolean;
  readonly showAnnotationsTab: boolean;
  readonly showReviewTab: boolean;
  readonly showCatchUpTab?: boolean;
  readonly lookup?: ReaderLookupState | undefined;
  readonly annotationsContent?: ReactNode;
  readonly reviewContent?: ReactNode;
  readonly catchUpContent?: ReactNode;
  readonly themeVars?: ReaderThemeCssProperties | undefined;
  readonly sidebarRef: React.RefObject<HTMLDivElement | null>;
}

/**
 * Shared desktop docked / mobile Sheet host rendering a single `<ReaderLookupSidebar />`
 * configuration (RD-11).
 */
export const ReaderSidebarHost = memo(function ReaderSidebarHost({
  open,
  isDesktopViewport,
  activeTab,
  onChangeTab,
  onClose,
  onOpenChange,
  showLookupTab,
  showAnnotationsTab,
  showReviewTab,
  showCatchUpTab = true,
  lookup,
  annotationsContent,
  reviewContent,
  catchUpContent,
  themeVars,
  sidebarRef,
}: ReaderSidebarHostProps) {
  const hasAnyTab = showLookupTab || showAnnotationsTab || showReviewTab;
  const showPanel = hasAnyTab && open;

  const sidebarContent = (
    <ReaderLookupSidebar
      open={open}
      activeTab={activeTab}
      onChangeTab={onChangeTab}
      onClose={onClose}
      showLookupTab={showLookupTab}
      showAnnotationsTab={showAnnotationsTab}
      showReviewTab={showReviewTab}
      showCatchUpTab={showCatchUpTab}
      lookup={lookup}
      annotationsContent={annotationsContent}
      reviewContent={reviewContent}
      catchUpContent={catchUpContent}
      themeVars={themeVars}
    />
  );

  if (isDesktopViewport) {
    return (
      <AnimatePresence initial={false}>
        {showPanel && (
          <motion.div
            key="lector-desktop-sidebar"
            ref={sidebarRef}
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 16 }}
            transition={{ duration: 0.22, ease: NEO_SWISS_EASE }}
            className="hidden h-full w-[360px] shrink-0 border-l border-[var(--reader-border)] lg:block"
          >
            {sidebarContent}
          </motion.div>
        )}
      </AnimatePresence>
    );
  }

  if (!hasAnyTab) {
    return null;
  }

  return (
    <Sheet open={showPanel} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        style={themeVars}
        className="w-[min(390px,94vw)] border-l border-[var(--reader-border)] bg-[var(--reader-canvas)] p-0 text-[var(--reader-ink)]"
      >
        {sidebarContent}
      </SheetContent>
    </Sheet>
  );
});
