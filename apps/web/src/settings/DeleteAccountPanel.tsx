import type { DeletionStatusData, StartDeletionRequest } from "@lector/contracts";
import { type FormEvent, useState } from "react";
import { Badge } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";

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

  const failedSteps = status?.job?.steps.filter((step) => step.status === "failed") ?? [];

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
      className="flex h-full flex-col gap-6 rounded-[20px] bg-[var(--destructive-soft)] p-6 sm:p-8"
    >
      <div className="flex flex-col gap-1">
        <h3
          id="delete-account-heading"
          className="m-0 font-display text-[1.5rem] font-normal leading-snug text-[var(--destructive)]"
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
          <p className="m-0 font-sans text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]">
            {status.backupRetentionDisclosure}
          </p>
        </div>
      )}

      {status && status.localCleanupInstructions.length > 0 && (
        <div className="flex flex-col gap-2 rounded-[14px] bg-[var(--background)]/70 p-4">
          <h4 className="m-0 font-sans text-[0.8125rem] font-medium text-[var(--foreground)]">
            Cleaning up this device
          </h4>
          <ul className="m-0 flex list-disc flex-col gap-1 pl-5 font-sans text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]">
            {status.localCleanupInstructions.map((instruction) => (
              <li key={instruction}>{instruction}</li>
            ))}
          </ul>
        </div>
      )}

      {failedSteps.length > 0 && (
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

      <form onSubmit={handleSubmit} className="flex flex-1 flex-col gap-5">
        <fieldset disabled={busy} className="m-0 flex flex-col gap-3 border-0 p-0">
          <legend className="sr-only">Confirm account deletion</legend>
          <label className="flex cursor-pointer items-start gap-3 font-sans text-[0.875rem] leading-relaxed text-[var(--foreground)]">
            <input
              type="checkbox"
              name="confirmAccountDeletion"
              checked={confirmAccountDeletion}
              onChange={(event) => setConfirmAccountDeletion(event.target.checked)}
              className="mt-1 size-4 shrink-0 cursor-pointer accent-[var(--destructive)]"
            />
            <span>I understand this permanently deletes my Lector account and reading data.</span>
          </label>
          <label className="flex cursor-pointer items-start gap-3 font-sans text-[0.875rem] leading-relaxed text-[var(--foreground)]">
            <input
              type="checkbox"
              name="confirmDeleteManagedDriveFiles"
              checked={confirmDeleteManagedDriveFiles}
              onChange={(event) => setConfirmDeleteManagedDriveFiles(event.target.checked)}
              className="mt-1 size-4 shrink-0 cursor-pointer accent-[var(--destructive)]"
            />
            <span>
              Also remove book copies that Lector saved to my Google Drive (other files in my Drive
              are never touched)
            </span>
          </label>
        </fieldset>

        {error && (
          <p
            role="alert"
            className="m-0 rounded-[12px] bg-[var(--background)]/85 px-4 py-3 font-sans text-[0.875rem] text-[var(--destructive)]"
          >
            {error}
          </p>
        )}

        <div className="mt-auto flex flex-wrap items-center gap-3">
          <Button type="submit" variant="destructive" disabled={busy || !confirmAccountDeletion}>
            {busy ? "Deleting…" : "Delete my account"}
          </Button>
          {onClearLocalData && (
            <Button variant="secondary" disabled={busy} onClick={onClearLocalData}>
              Remove saved books from this device
            </Button>
          )}
        </div>
      </form>
    </section>
  );
}
