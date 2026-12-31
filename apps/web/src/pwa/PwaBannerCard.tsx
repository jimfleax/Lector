import { X } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../components/ui/button.js";
import { useContextMenuActions } from "../components/ui/context-menu.js";

export interface PwaBannerCardProps {
  readonly role: "alert" | "status";
  readonly ariaLive: "assertive" | "polite";
  readonly message: string;
  readonly dismissLabel: string;
  readonly dismissAriaLabel: string;
  readonly actionLabel: string;
  readonly actionMenuId: string;
  readonly actionMenuLabel: string;
  readonly actionMenuIcon: ReactNode;
  readonly dismissMenuId: string;
  readonly onDismiss: () => void;
  readonly onAction: () => void;
}

export function PwaBannerCard({
  role,
  ariaLive,
  message,
  dismissLabel,
  dismissAriaLabel,
  actionLabel,
  actionMenuId,
  actionMenuLabel,
  actionMenuIcon,
  dismissMenuId,
  onDismiss,
  onAction,
}: PwaBannerCardProps) {
  const { openContextMenu } = useContextMenuActions();

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: passive contextmenu scoping wrapper
    <div
      role={role}
      aria-live={ariaLive}
      onContextMenu={(event) => {
        openContextMenu(event, {
          label: message,
          items: [
            {
              kind: "action",
              id: actionMenuId,
              label: actionMenuLabel,
              icon: actionMenuIcon,
              onSelect: onAction,
            },
            {
              kind: "action",
              id: dismissMenuId,
              label: "Dismiss",
              icon: <X className="size-4" strokeWidth={1.75} />,
              onSelect: onDismiss,
            },
          ],
        });
      }}
      className="pointer-events-auto flex w-full max-w-sm items-center justify-between gap-2.5 rounded-[14px] border border-[var(--border)] bg-[var(--popover)] px-3 py-2.5 text-[var(--foreground)] shadow-lg sm:gap-3 sm:px-4 sm:py-3"
    >
      <span className="min-w-0 text-[0.875rem] font-medium">{message}</span>
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <Button
          variant="ghost"
          size="sm"
          className="touch-hit"
          onClick={onDismiss}
          aria-label={dismissAriaLabel}
        >
          {dismissLabel}
        </Button>
        <Button size="sm" className="touch-hit" onClick={onAction}>
          {actionLabel}
        </Button>
      </div>
    </div>
  );
}
