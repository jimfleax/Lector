import type { PendingAiConsent } from "./useAi.js";

export interface AiConsentDialogProps {
  readonly pendingConsent: PendingAiConsent;
  readonly loading?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

export function AiConsentDialog(props: AiConsentDialogProps) {
  const { pendingConsent, loading = false, onConfirm, onCancel } = props;

  return (
    <dialog open aria-labelledby="ai-consent-title">
      <h2 id="ai-consent-title">Confirm AI request ({pendingConsent.draft.task})</h2>
      <p>Only this selected snippet is sent, never the full book.</p>

      <div>
        <h3>Text to send</h3>
        <pre>{pendingConsent.snippetPreview}</pre>
        {pendingConsent.isTruncated && <p>Preview truncated for display.</p>}
      </div>

      <div>
        <h3>Data retention disclosure</h3>
        <p>{pendingConsent.retentionDisclosure}</p>
        {pendingConsent.disclosureWarnings.length > 0 && (
          <ul>
            {pendingConsent.disclosureWarnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <button type="button" disabled={loading} onClick={onCancel}>
          Cancel
        </button>
        <button type="button" disabled={loading} onClick={onConfirm}>
          Send to AI
        </button>
      </div>
    </dialog>
  );
}
