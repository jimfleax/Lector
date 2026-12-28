import { Button } from "../components/ui/button.js";

export interface LogoutWarningDialogProps {
  readonly open: boolean;
  readonly pendingCount: number;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

export function LogoutWarningDialog(props: LogoutWarningDialogProps) {
  const { open, pendingCount, onCancel, onConfirm } = props;

  if (!open || pendingCount <= 0) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 backdrop-blur-[3px]">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="logout-warning-title"
        className="lector-popover-surface w-full max-w-md rounded-[20px] p-6 font-sans text-[var(--popover-foreground)]"
      >
        <h2
          id="logout-warning-title"
          className="m-0 mb-2 font-display text-[1.5rem] leading-tight font-medium text-[var(--foreground)]"
        >
          Unsynced changes on this device
        </h2>
        <p className="m-0 mb-6 text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]">
          You have{" "}
          <span className="font-medium text-[var(--foreground)] tabular-nums">{pendingCount}</span>{" "}
          unsynced {pendingCount === 1 ? "change" : "changes"} pending. Signing out now will pause
          syncing until you sign back into this account.
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" onClick={onConfirm}>
            Sign out anyway
          </Button>
        </div>
      </div>
    </div>
  );
}
