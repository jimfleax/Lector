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
      className="flex flex-col gap-6 rounded-[20px] bg-[var(--destructive-soft)] p-6 sm:p-8"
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
            Backup retention disclosure
          </h4>
          <p className="m-0 font-sans text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]">
            {status.backupRetentionDisclosure}
          </p>
        </div>
      )}

      {status && status.localCleanupInstructions.length > 0 && (
        <div className="flex flex-col gap-2 rounded-[14px] bg-[var(--background)]/70 p-4">
          <h4 className="m-0 font-sans text-[0.8125rem] font-medium text-[var(--foreground)]">
            Local device cleanup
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
              Deletion interrupted
            </h4>
            <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
              The following step(s) failed and can be resumed safely:
            </p>
          </div>
          <ul className="m-0 flex list-none flex-col gap-2 p-0 font-sans text-[0.875rem] tabular-nums">
            {failedSteps.map((step) => (
              <li key={step.name} className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-[var(--foreground)]">{step.name}</span>
                {step.lastErrorCode ? (
                  <Badge variant="destructive">({step.lastErrorCode})</Badge>
                ) : null}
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
                Resume deletion
              </Button>
            </div>
          )}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <fieldset disabled={busy} className="m-0 flex flex-col gap-3 border-0 p-0">
          <legend className="sr-only">Step 1 &amp; 2 confirmation</legend>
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
              Also delete Lector-managed book copies from Google Drive (files you created outside
              Lector are never touched)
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

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="destructive" disabled={busy || !confirmAccountDeletion}>
            {busy ? "Deleting..." : "Delete account"}
          </Button>
          {onClearLocalData && (
            <Button variant="secondary" disabled={busy} onClick={onClearLocalData}>
              Clear local device cache
            </Button>
          )}
        </div>
      </form>
    </section>
  );
}
