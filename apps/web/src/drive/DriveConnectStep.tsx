import { Button } from "@/components/ui/button.js";
import { Reveal } from "@/components/ui/motion-primitives.js";

export interface DriveConnectStepProps {
  readonly busy?: boolean;
  readonly error?: string | null;
  readonly unavailable?: boolean;
  readonly onConnect: () => void;
  readonly onSkip: () => void;
}

export function DriveConnectStep(props: DriveConnectStepProps) {
  const { busy = false, error = null, unavailable = false, onConnect, onSkip } = props;

  return (
    <Reveal className="mx-auto w-full max-w-[1200px] font-sans text-[var(--foreground)]">
      <section
        aria-label="Connect Google Drive"
        className="flex flex-col gap-4 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:gap-5 sm:rounded-[20px] sm:p-8"
      >
        <div className="flex flex-col gap-2">
          <h2 className="m-0 font-serif text-[1.25rem] leading-tight font-normal tracking-[-0.015em] text-[var(--foreground)] sm:text-[1.75rem]">
            Connect Google Drive (optional)
          </h2>
          <p className="m-0 max-w-[62ch] text-[0.9375rem] leading-relaxed text-[var(--muted-foreground)]">
            Connect your Google Drive to back up your books in your own Drive folder. You can skip
            this and keep reading books stored on this device.
          </p>
        </div>

        <p className="m-0 max-w-[68ch] rounded-[14px] bg-[var(--background)] px-4 py-3 text-[0.8125rem] leading-relaxed text-[var(--muted-foreground)]">
          What Lector can access: Only the books Lector saves for you and files you choose to share.
          Lector never looks at or scans anything else in your Google Drive.
        </p>

        {unavailable ? (
          <p
            role="status"
            className="m-0 rounded-[12px] bg-[var(--background)] px-4 py-3 text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]"
          >
            {error ??
              "Google Drive isn't available right now. You can keep reading books on this device."}
          </p>
        ) : (
          error && (
            <p
              role="alert"
              className="m-0 rounded-[12px] bg-[var(--destructive-soft)] px-4 py-3 text-[0.875rem] text-[var(--destructive)]"
            >
              {error}
            </p>
          )
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            variant={unavailable ? "secondary" : "default"}
            disabled={busy || unavailable}
            title={unavailable ? "Google Drive isn't available right now" : undefined}
            onClick={onConnect}
          >
            Connect Google Drive
          </Button>
          <Button
            type="button"
            variant={unavailable ? "default" : "ghost"}
            disabled={busy}
            onClick={onSkip}
          >
            Skip for now
          </Button>
        </div>
      </section>
    </Reveal>
  );
}
