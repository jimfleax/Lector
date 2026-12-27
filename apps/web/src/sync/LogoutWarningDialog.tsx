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
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="logout-warning-title"
      style={{
        border: "1px solid #18181b",
        borderRadius: 6,
        padding: "1rem",
        margin: "1rem 0",
        backgroundColor: "#ffffff",
      }}
    >
      <h2 id="logout-warning-title" style={{ margin: "0 0 0.5rem", fontSize: "1.05rem" }}>
        Unsynced changes on this device
      </h2>
      <p style={{ margin: "0 0 0.75rem" }}>
        You have {pendingCount} unsynced {pendingCount === 1 ? "change" : "changes"} pending.
        Signing out now will pause syncing until you sign back into this account.
      </p>
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" onClick={onConfirm}>
          Sign out anyway
        </button>
      </div>
    </div>
  );
}
