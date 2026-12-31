import { Copy } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { type ContextMenuItemDef, copyTextToClipboard } from "@/components/ui/context-menu.js";
import { cn } from "@/lib/utils.js";

export interface SearchResultGroupProps<T> {
  readonly heading: string;
  readonly items: readonly T[];
  readonly startIndex: number;
  readonly activeIndex: number;
  readonly getKey: (item: T) => string;
  readonly getId: (item: T) => string;
  readonly getPrimary: (item: T) => string;
  readonly getSecondary?: (item: T) => string | null | undefined;
  readonly getCopyLabel: () => string;
  readonly getCopyText: (item: T) => string;
  readonly getOpenId: (item: T) => string;
  readonly getCopyId: (item: T) => string;
  readonly renderIcon: () => ReactNode;
  readonly onSelect: (item: T) => void;
  readonly onHoverIndex: (index: number) => void;
  readonly onOpenContextMenu: (
    event: MouseEvent<HTMLButtonElement>,
    options: { label: string; items: ContextMenuItemDef[] },
  ) => void;
}

export function SearchResultGroup<T>({
  heading,
  items,
  startIndex,
  activeIndex,
  getKey,
  getId,
  getPrimary,
  getSecondary,
  getCopyLabel,
  getCopyText,
  getOpenId,
  getCopyId,
  renderIcon,
  onSelect,
  onHoverIndex,
  onOpenContextMenu,
}: SearchResultGroupProps<T>) {
  if (items.length === 0) {
    return null;
  }

  return (
    <fieldset className="m-0 flex flex-col gap-0.5 border-0 p-0">
      <legend className="px-2.5 pt-1 text-[0.72rem] font-medium text-[var(--muted-foreground)]">
        {heading}
      </legend>
      {items.map((item, offset) => {
        const index = startIndex + offset;
        const primary = getPrimary(item);
        const secondary = getSecondary?.(item);
        const isActive = index === activeIndex;
        return (
          <button
            key={getKey(item)}
            id={getId(item)}
            type="button"
            role="option"
            aria-selected={isActive}
            data-search-result="true"
            data-active={isActive ? "true" : undefined}
            onMouseEnter={() => onHoverIndex(index)}
            onClick={() => onSelect(item)}
            onContextMenu={(event) => {
              onOpenContextMenu(event, {
                label: primary,
                items: [
                  {
                    kind: "action",
                    id: getOpenId(item),
                    label: `Open ${primary}`,
                    icon: renderIcon(),
                    onSelect: () => onSelect(item),
                  },
                  {
                    kind: "action",
                    id: getCopyId(item),
                    label: getCopyLabel(),
                    icon: <Copy className="size-4" strokeWidth={1.75} />,
                    onSelect: () => {
                      void copyTextToClipboard(getCopyText(item));
                    },
                  },
                ],
              });
            }}
            className={cn(
              "flex w-full cursor-pointer appearance-none items-center gap-2.5 rounded-[9px] border-0 px-2.5 py-2 text-left font-sans text-[0.84rem] text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]",
              isActive ? "bg-[var(--surface-hover)]" : "bg-transparent",
            )}
          >
            {renderIcon()}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{primary}</span>
              {secondary ? (
                <span className="block truncate text-[0.75rem] text-[var(--muted-foreground)]">
                  {secondary}
                </span>
              ) : null}
            </span>
          </button>
        );
      })}
    </fieldset>
  );
}
