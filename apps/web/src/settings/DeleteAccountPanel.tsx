import type { DeletionStatusData, StartDeletionRequest } from "@lector/contracts";
import { Copy, RefreshCw } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";
import { Checkbox } from "@/components/ui/checkbox.js";
import {
  type ContextMenuItemDef,
  shouldAllowNativeContextMenu,
  useContextMenu,
} from "@/components/ui/context-menu.js";
import { copyTextToClipboard } from "@/lib/clipboard.js";

export interface DeleteAccountPanelProps {
  readonly status?: DeletionStatusData | null;
  readonly deletionResumeToken?: string | undefined;
  readonly busy?: boolean;
  readonly error?: string | null;
  readonly onStartDeletion: (input: StartDeletionRequest) => void;
  readonly onResumeDeletion?: (resumeToken?: string) => void;
  readonly onClearLocalData?: () => void;
}

const DELETION_STEP_LABELS: Readonly<Record<string, string>> = {
  sessions: "Sign out of all devices",
  ai_private_cache: "Remove saved AI history",
  sync_state: "Clear synced changes",
  user_data: "Remove library, notes, and reading progress",
  drive_revoke: "Disconnect Google Drive",
  drive_managed_files: "Remove Lector copies from Google Drive",
  identity_and_user: "Delete account profile",
};

function getDeletionStepLabel(stepName: string): string {
  return DELETION_STEP_LABELS[stepName] ?? "Cleanup step";
}

export function DeleteAccountPanel(props: DeleteAccountPanelProps) {
  const {
    status = null,
    deletionResumeToken,
    busy = false,
    error = null,
    onStartDeletion,
    onResumeDeletion,
    onClearLocalData,
  } = props;

  const [confirmAccountDeletion, setConfirmAccountDeletion] = useState(false);
  const [confirmDeleteManagedDriveFiles, setConfirmDeleteManagedDriveFiles] = useState(false);
  const { openContextMenu } = useContextMenu();

  const jobState = status?.job?.state;
  const steps = status?.job?.steps ?? [];
  const failedSteps = steps.filter((step) => step.status === "failed");
  const isCompleted = jobState === "completed";
  const isInProgress = jobState === "pending" || jobState === "in_progress";

  const prevJobStateRef = useRef(jobState);
  useEffect(() => {
    if (prevJobStateRef.current !== jobState) {
      prevJobStateRef.current = jobState;
      setConfirmAccountDeletion(false);
      setConfirmDeleteManagedDriveFiles(false);
    }
  }, [jobState]);

  const menuItems: ContextMenuItemDef[] = [
    ...(deletionResumeToken && onResumeDeletion
      ? [
          {
            kind: "action" as const,
            id: "delete-account-retry",
            label: "Try deleting again",
            icon: <RefreshCw className="size-4" strokeWidth={1.9} />,
            disabled: busy,
            onSelect: () => onResumeDeletion(deletionResumeToken),
          },
        ]
      : []),
    ...(error
      ? [
          {
            kind: "action" as const,
            id: "delete-account-copy-error",
            label: "Copy error",
            icon: <Copy className="size-4" strokeWidth={1.9} />,
            onSelect: () => {
              void copyTextToClipboard(error);
            },
          },
        ]
      : []),
  ];

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmAccountDeletion) {
      return;
    }
    onStartDeletion({
      confirmAccountDeletion: true,
      confirmDeleteManagedDriveFiles,
    });
  }

  return (
    <section
      aria-labelledby="delete-account-heading"
      onContextMenu={(event) => {
        if (menuItems.length === 0 || shouldAllowNativeContextMenu(event.target)) {
          return;
        }
        openContextMenu(event, { items: menuItems, label: "Delete account" });
      }}
      className="flex h-full flex-col gap-4 rounded-[16px] bg-[var(--destructive-soft)] p-4 sm:gap-6 sm:rounded-[20px] sm:p-8"
    >
      <div className="flex flex-col gap-1">
        <h3
          id="delete-account-heading"
          className="m-0 font-display text-[1.25rem] font-normal leading-snug text-[var(--destructive)] sm:text-[1.5rem]"
        >
          Delete account
        </h3>
        <p className="m-0 font-sans text-[0.875rem] text-[var(--foreground)]/80">
          Permanently remove your Lector account and reading data. Export your library first if you
          want to keep a copy.
        </p>
      </div>

      {status?.backupRetentionDisclosure && (
        <div className="flex flex-col gap-1 rounded-[14px] bg-[var(--background)]/70 p-4">
          <h4 className="m-0 font-sans text-[0.8125rem] font-medium text-[var(--foreground)]">
            About backups
          </h4>
          <p
            data-selectable="true"
            className="select-text m-0 font-sans text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]"
          >
            {status.backupRetentionDisclosure}
          </p>
        </div>
      )}

      {status && status.localCleanupInstructions.length > 0 && (
        <div className="flex flex-col gap-2 rounded-[14px] bg-[var(--background)]/70 p-4">
          <h4 className="m-0 font-sans text-[0.8125rem] font-medium text-[var(--foreground)]">
            Cleaning up this device
          </h4>
          <ul
            data-selectable="true"
            className="select-text m-0 flex list-disc flex-col gap-1 pl-5 font-sans text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]"
          >
            {status.localCleanupInstructions.map((instruction) => (
              <li key={instruction}>{instruction}</li>
            ))}
          </ul>
        </div>
      )}

      {isCompleted && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col gap-3 rounded-[14px] bg-[var(--background)]/85 p-4"
        >
          <div className="flex flex-col gap-1">
            <h4 className="m-0 font-sans text-[0.875rem] font-medium text-[var(--foreground)]">
              Account deleted
            </h4>
            <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
              Your Lector account and reading data have been permanently removed.
            </p>
          </div>
          {onClearLocalData && (
            <div>
              <Button variant="secondary" disabled={busy} onClick={onClearLocalData}>
                Remove saved books from this device
              </Button>
            </div>
          )}
        </div>
      )}

      {isInProgress && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col gap-3 rounded-[14px] bg-[var(--background)]/85 p-4"
        >
          <div className="flex flex-col gap-1">
            <h4 className="m-0 font-sans text-[0.875rem] font-medium text-[var(--foreground)]">
              Deletion in progress
            </h4>
            <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
              We&apos;re removing your account data now:
            </p>
          </div>
          {steps.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-2 p-0 font-sans text-[0.875rem]">
              {steps.map((step) => (
                <li key={step.name} className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-[var(--foreground)]">
                    {getDeletionStepLabel(step.name)}
                  </span>
                  <Badge
                    variant={
                      step.status === "completed"
                        ? "success"
                        : step.status === "failed"
                          ? "destructive"
                          : "neutral"
                    }
                  >
                    {step.status === "completed"
                      ? "Done"
                      : step.status === "failed"
                        ? "Needs retry"
                        : step.status === "pending"
                          ? "Waiting"
                          : "In progress"}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {!isCompleted && failedSteps.length > 0 && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-[14px] bg-[var(--background)]/85 p-4"
        >
          <div className="flex flex-col gap-1">
            <h4 className="m-0 font-sans text-[0.875rem] font-medium text-[var(--destructive)]">
              Account deletion paused
            </h4>
            <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
              We couldn&apos;t finish every step. You can safely try again below:
            </p>
          </div>
          <ul className="m-0 flex list-none flex-col gap-2 p-0 font-sans text-[0.875rem]">
            {failedSteps.map((step) => (
              <li key={step.name} className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-[var(--foreground)]">
                  {getDeletionStepLabel(step.name)}
                </span>
                <Badge variant="destructive">Needs retry</Badge>
              </li>
            ))}
          </ul>
          {onResumeDeletion && (
            <div>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => onResumeDeletion(deletionResumeToken)}
              >
                Try again
              </Button>
            </div>
          )}
        </div>
      )}

      {!isCompleted && (
        <form onSubmit={handleSubmit} className="flex flex-1 flex-col gap-5">
          <fieldset
            disabled={busy || isInProgress}
            className="m-0 flex flex-col gap-3 border-0 p-0"
          >
            <legend className="sr-only">Confirm account deletion</legend>
            <div className="flex items-start gap-3 font-sans text-[0.875rem] leading-relaxed text-[var(--foreground)]">
              <Checkbox
                id="confirm-account-deletion"
                name="confirmAccountDeletion"
                checked={confirmAccountDeletion}
                disabled={busy || isInProgress}
                onCheckedChange={(checked) => setConfirmAccountDeletion(checked === true)}
                className="mt-1 border-[var(--destructive)]/50 data-[state=checked]:border-[var(--destructive)] data-[state=checked]:bg-[var(--destructive)]"
              />
              <label htmlFor="confirm-account-deletion" className="cursor-pointer">
                I understand this permanently deletes my Lector account and reading data.
              </label>
            </div>
            <div className="flex items-start gap-3 font-sans text-[0.875rem] leading-relaxed text-[var(--foreground)]">
              <Checkbox
                id="confirm-delete-drive-files"
                name="confirmDeleteManagedDriveFiles"
                checked={confirmDeleteManagedDriveFiles}
                disabled={busy || isInProgress}
                onCheckedChange={(checked) => setConfirmDeleteManagedDriveFiles(checked === true)}
                className="mt-1 border-[var(--destructive)]/50 data-[state=checked]:border-[var(--destructive)] data-[state=checked]:bg-[var(--destructive)]"
              />
              <label htmlFor="confirm-delete-drive-files" className="cursor-pointer">
                Also remove book copies that Lector saved to my Google Drive (other files in my
                Drive are never touched)
              </label>
            </div>
          </fieldset>

          {error && (
            <p
              role="alert"
              data-selectable="true"
              className="select-text m-0 rounded-[12px] bg-[var(--background)]/85 px-4 py-3 font-sans text-[0.875rem] text-[var(--destructive)]"
            >
              {error}
            </p>
          )}

          <div className="mt-auto flex flex-wrap items-center gap-3">
            <Button
              type="submit"
              variant="destructive"
              disabled={busy || isInProgress || !confirmAccountDeletion}
            >
              {busy || isInProgress ? "Deleting…" : "Delete my account"}
            </Button>
            {onClearLocalData && (
              <Button type="button" variant="secondary" disabled={busy} onClick={onClearLocalData}>
                Remove saved books from this device
              </Button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
