import type { BookFormat } from "@lector/contracts";
import type { ReactNode } from "react";

export interface ReaderMenuActionDescriptor {
  readonly id: string;
  readonly label: string;
  readonly icon: ReactNode;
  readonly onSelect: () => void;
  readonly hideOnCoarseNoHover?: boolean | undefined;
}

export interface ReaderTopBarActionDescriptor {
  readonly id: string;
  readonly ariaLabel: string;
  readonly tooltip: string;
  readonly menuLabel: string;
  readonly pressed: boolean;
  readonly filled?: boolean | undefined;
  readonly sidebarToggle?: boolean | undefined;
  readonly icon: ReactNode;
  readonly onClick: () => void;
}

export interface BuildMoreMenuDescriptorsInput {
  readonly format: BookFormat;
  readonly hasMetricsIndex: boolean;
  readonly hasReview: boolean;
  readonly onOpenJumpDialog: () => void;
  readonly onOpenReview: () => void;
  readonly onOpenShortcuts: () => void;
  readonly icons: {
    readonly jump: ReactNode;
    readonly review: ReactNode;
    readonly shortcuts: ReactNode;
  };
}

export function buildReaderMoreActionDescriptors(
  input: BuildMoreMenuDescriptorsInput,
): ReaderMenuActionDescriptor[] {
  const actions: ReaderMenuActionDescriptor[] = [];
  if (input.hasMetricsIndex) {
    actions.push({
      id: "jump-to-location",
      label: input.format === "pdf" ? "Go to page…" : "Go to location…",
      icon: input.icons.jump,
      onSelect: input.onOpenJumpDialog,
    });
  }
  if (input.hasReview) {
    actions.push({
      id: "book-review",
      label: "Book review",
      icon: input.icons.review,
      onSelect: input.onOpenReview,
    });
  }
  actions.push({
    id: "keyboard-shortcuts",
    label: "Keyboard shortcuts",
    icon: input.icons.shortcuts,
    onSelect: input.onOpenShortcuts,
    hideOnCoarseNoHover: true,
  });
  return actions;
}
