import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../components/ui/alert-dialog.js";
import { Button } from "../components/ui/button.js";

export interface LogoutWarningDialogProps {
  readonly open: boolean;
  readonly pendingCount: number;
  readonly busy?: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

/**
 * Inner content for LogoutWarningDialog, exported separately so SSR unit tests
 * can assert pending count copy and actions without a DOM portal target.
 */
export function LogoutWarningDialogBody({
  pendingCount,
  busy = false,
  onCancel,
  onConfirm,
}: Omit<LogoutWarningDialogProps, "open">) {
  return (
    <>
      <p className="m-0 text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]">
        You have{" "}
        <span className="font-medium text-[var(--foreground)] tabular-nums">{pendingCount}</span>{" "}
        {pendingCount === 1 ? "change" : "changes"} that haven&apos;t synced yet. Signing out will
        pause syncing until you sign back into this account.
      </p>
      <AlertDialogFooter>
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" variant="destructive" disabled={busy} onClick={onConfirm}>
          Sign out anyway
        </Button>
      </AlertDialogFooter>
    </>
  );
}

export function LogoutWarningDialog(props: LogoutWarningDialogProps) {
  const { open, pendingCount, busy = false, onCancel, onConfirm } = props;

  if (!open || pendingCount <= 0) {
    return null;
  }

  return (
    <AlertDialog open={open} onOpenChange={(nextOpen) => !nextOpen && !busy && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle id="logout-warning-title">Changes not yet synced</AlertDialogTitle>
          <AlertDialogDescription>
            You have{" "}
            <span className="font-medium text-[var(--foreground)] tabular-nums">
              {pendingCount}
            </span>{" "}
            {pendingCount === 1 ? "change" : "changes"} that haven&apos;t synced yet. Signing out
            will pause syncing until you sign back into this account.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={onConfirm}>
            Sign out anyway
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
