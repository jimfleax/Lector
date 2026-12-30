import { Button } from "../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.js";
import type { PendingAiConsent } from "./useAi.js";

export interface AiConsentDialogProps {
  readonly pendingConsent: PendingAiConsent;
  readonly loading?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

/**
 * Inner content for AiConsentDialog, exported separately so SSR unit tests
 * can assert consent disclosures and actions without a DOM portal target.
 */
export function AiConsentDialogBody({
  pendingConsent,
  loading = false,
  onConfirm,
  onCancel,
}: AiConsentDialogProps) {
  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
        Only this selected snippet is sent, never the full book.
      </p>
      <div className="flex flex-col gap-2 rounded-[12px] bg-[var(--surface-soft)] p-3 sm:rounded-[14px] sm:p-3.5">
        <h3 className="m-0 font-sans text-[0.75rem] font-medium uppercase tracking-[0.06em] text-[var(--muted-foreground)]">
          Text to send
        </h3>
        <pre className="m-0 max-h-[min(40dvh,14rem)] overflow-auto whitespace-pre-wrap break-words font-sans text-[0.875rem] leading-relaxed text-[var(--foreground)]">
          {pendingConsent.snippetPreview}
        </pre>
        {pendingConsent.isTruncated && (
          <p className="m-0 font-sans text-[0.75rem] text-[var(--muted-foreground)]">
            Only the start of your selection is shown here.
          </p>
        )}
      </div>

      <div className="flex flex-col gap-2 rounded-[12px] bg-[var(--warning-soft)] p-3 sm:rounded-[14px] sm:p-3.5">
        <h3 className="m-0 font-sans text-[0.75rem] font-medium uppercase tracking-[0.06em] text-[var(--warning)]">
          How this text is used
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

      <DialogFooter className="pt-1">
        <Button variant="ghost" disabled={loading} onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="default" disabled={loading} onClick={onConfirm}>
          Send to AI
        </Button>
      </DialogFooter>
    </div>
  );
}

export function AiConsentDialog(props: AiConsentDialogProps) {
  const { pendingConsent, loading = false, onConfirm, onCancel } = props;

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-[32rem] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Send selection to AI? ({pendingConsent.draft.task})</DialogTitle>
          <DialogDescription className="sr-only">
            Only this selected snippet is sent, never the full book.
          </DialogDescription>
        </DialogHeader>
        <AiConsentDialogBody
          pendingConsent={pendingConsent}
          loading={loading}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      </DialogContent>
    </Dialog>
  );
}
