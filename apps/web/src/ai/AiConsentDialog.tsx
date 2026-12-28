import { Button } from "../components/ui/button.js";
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b101b]/35 p-4 backdrop-blur-[2px]">
      <dialog
        open
        aria-labelledby="ai-consent-title"
        className="lector-popover-surface static m-0 flex w-full max-w-[32rem] flex-col gap-4 rounded-[20px] bg-[var(--popover)] p-6 text-[var(--popover-foreground)]"
      >
        <div className="flex flex-col gap-1">
          <h2
            id="ai-consent-title"
            className="m-0 font-[var(--font-display)] text-[1.4rem] font-medium leading-tight text-[var(--foreground)]"
          >
            Confirm AI request ({pendingConsent.draft.task})
          </h2>
          <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
            Only this selected snippet is sent, never the full book.
          </p>
        </div>

        <div className="flex flex-col gap-2 rounded-[14px] bg-[var(--surface-soft)] p-3.5">
          <h3 className="m-0 font-sans text-[0.75rem] font-medium uppercase tracking-[0.06em] text-[var(--muted-foreground)]">
            Text to send
          </h3>
          <pre className="m-0 max-h-40 overflow-auto whitespace-pre-wrap break-words font-sans text-[0.875rem] leading-relaxed text-[var(--foreground)]">
            {pendingConsent.snippetPreview}
          </pre>
          {pendingConsent.isTruncated && (
            <p className="m-0 font-sans text-[0.75rem] text-[var(--muted-foreground)]">
              Preview truncated for display.
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2 rounded-[14px] bg-[var(--warning-soft)] p-3.5">
          <h3 className="m-0 font-sans text-[0.75rem] font-medium uppercase tracking-[0.06em] text-[var(--warning)]">
            Data retention disclosure
          </h3>
          <p className="m-0 font-sans text-[0.8125rem] leading-relaxed text-[var(--foreground)]">
            {pendingConsent.retentionDisclosure}
          </p>
          {pendingConsent.disclosureWarnings.length > 0 && (
            <ul className="m-0 flex list-disc flex-col gap-1 pl-4 font-sans text-[0.8125rem] leading-relaxed text-[var(--foreground)]">
              {pendingConsent.disclosureWarnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="ghost" disabled={loading} onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="default" disabled={loading} onClick={onConfirm}>
            Send to AI
          </Button>
        </div>
      </dialog>
    </div>
  );
}
