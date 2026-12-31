import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.js";
import type { ReaderThemeCssProperties } from "../theme/reader-theme-types.js";
import { READER_SHORTCUT_SPECS, type ReaderShortcutSpec } from "./useReaderShortcuts.js";

export interface ReaderShortcutsDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly themeVars?: ReaderThemeCssProperties | undefined;
}

const SHORTCUT_GROUPS: ReadonlyArray<ReaderShortcutSpec["group"]> = [
  "Navigation",
  "Reading & panels",
  "Typography",
];

export function ReaderShortcutsList() {
  return (
    <div className="flex flex-col gap-4 font-sans text-[var(--reader-ink)]">
      {SHORTCUT_GROUPS.map((group) => {
        const items = READER_SHORTCUT_SPECS.filter((spec) => spec.group === group);
        return (
          <section key={group} aria-label={group} className="flex flex-col gap-2">
            <h3 className="m-0 font-sans text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-[var(--reader-muted)]">
              {group}
            </h3>
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {items.map((item) => (
                <li
                  key={item.action}
                  className="flex items-center justify-between gap-2 rounded-[10px] px-1.5 py-1.5 hover:bg-[var(--reader-surface)] sm:gap-4 sm:px-2"
                >
                  <span className="text-[0.8125rem] text-[var(--reader-ink)]">{item.label}</span>
                  <span className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                    {item.keys.map((keyLabel) => (
                      <kbd
                        key={keyLabel}
                        className="inline-flex min-w-6 items-center justify-center rounded-[6px] border border-[var(--reader-border)] bg-[var(--reader-surface)] px-1.5 py-0.5 font-sans text-[0.6875rem] font-medium tabular-nums text-[var(--reader-ink)]"
                      >
                        {keyLabel}
                      </kbd>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function ReaderShortcutsDialog({
  open,
  onOpenChange,
  themeVars,
}: ReaderShortcutsDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        style={themeVars}
        className="max-w-[calc(100vw-1.5rem)] border-[var(--reader-border)] bg-[var(--reader-canvas)] p-4 text-[var(--reader-ink)] sm:max-w-md sm:p-6"
      >
        <DialogHeader>
          <DialogTitle className="font-display text-[var(--reader-ink)]">
            Keyboard shortcuts
          </DialogTitle>
          <DialogDescription className="text-[var(--reader-muted)]">
            Quick navigation and display controls while reading.
          </DialogDescription>
        </DialogHeader>
        <ReaderShortcutsList />
      </DialogContent>
    </Dialog>
  );
}
