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
            Connect your Google Drive to keep ebooks in your own cloud folder. You can skip this
            step and continue reading local files.
          </p>
        </div>

        <p className="m-0 max-w-[68ch] rounded-[14px] bg-[var(--background)] px-4 py-3 text-[0.8125rem] leading-relaxed text-[var(--muted-foreground)]">
          Scope disclosure: Lector requests only the{" "}
          <code className="rounded bg-[var(--surface-soft)] px-1.5 py-0.5 font-mono text-[0.75rem] text-[var(--foreground)]">
            drive.file
          </code>{" "}
          scope. Lector can only access files it creates or files you explicitly pick, and never
          scans unrelated Drive files.
        </p>

        {unavailable ? (
          <p
            role="status"
            className="m-0 rounded-[12px] bg-[var(--background)] px-4 py-3 text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]"
          >
            {error ??
              "Google Drive is currently unavailable. You can keep reading and managing local files."}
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
            title={unavailable ? "Google Drive is currently unavailable" : undefined}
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
