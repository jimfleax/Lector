import type { DeletionStatusData, StartDeletionRequest } from "@lector/contracts";
import { type FormEvent, useState } from "react";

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
    <section aria-labelledby="delete-account-heading">
      <h3 id="delete-account-heading">Delete account</h3>

      {status?.backupRetentionDisclosure && (
        <div>
          <h4>Backup retention disclosure</h4>
          <p>{status.backupRetentionDisclosure}</p>
        </div>
      )}

      {status && status.localCleanupInstructions.length > 0 && (
        <div>
          <h4>Local device cleanup</h4>
          <ul>
            {status.localCleanupInstructions.map((instruction) => (
              <li key={instruction}>{instruction}</li>
            ))}
          </ul>
        </div>
      )}

      {failedSteps.length > 0 && (
        <div role="alert">
          <h4>Deletion interrupted</h4>
          <p>The following step(s) failed and can be resumed safely:</p>
          <ul>
            {failedSteps.map((step) => (
              <li key={step.name}>
                <span>{step.name}</span>
                {step.lastErrorCode ? <span> ({step.lastErrorCode})</span> : null}
              </li>
            ))}
          </ul>
          {onResumeDeletion && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onResumeDeletion(deletionResumeToken)}
            >
              Resume deletion
            </button>
          )}
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <fieldset disabled={busy}>
          <legend>Step 1 &amp; 2 confirmation</legend>
          <div>
            <label>
              <input
                type="checkbox"
                name="confirmAccountDeletion"
                checked={confirmAccountDeletion}
                onChange={(event) => setConfirmAccountDeletion(event.target.checked)}
              />{" "}
              I understand this permanently deletes my Lector account and reading data.
            </label>
          </div>
          <div>
            <label>
              <input
                type="checkbox"
                name="confirmDeleteManagedDriveFiles"
                checked={confirmDeleteManagedDriveFiles}
                onChange={(event) => setConfirmDeleteManagedDriveFiles(event.target.checked)}
              />{" "}
              Also delete Lector-managed book copies from Google Drive (files you created outside
              Lector are never touched)
            </label>
          </div>
        </fieldset>

        {error && <p role="alert">{error}</p>}

        <button type="submit" disabled={busy || !confirmAccountDeletion}>
          {busy ? "Deleting..." : "Delete account"}
        </button>
      </form>

      {onClearLocalData && (
        <div>
          <button type="button" disabled={busy} onClick={onClearLocalData}>
            Clear local device cache
          </button>
        </div>
      )}
    </section>
  );
}
