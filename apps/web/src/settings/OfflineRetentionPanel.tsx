import type { OfflineRetentionDays } from "@lector/contracts";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button.js";

const RETENTION_OPTIONS: ReadonlyArray<{
  readonly value: OfflineRetentionDays;
  readonly label: string;
}> = [
  { value: 3, label: "3 days" },
  { value: 7, label: "7 days" },
  { value: 14, label: "14 days" },
  { value: 30, label: "30 days" },
];

export interface OfflineRetentionPanelProps {
  readonly retentionDays: OfflineRetentionDays;
  readonly saving?: boolean;
  readonly error?: string | null;
  readonly onSave: (days: OfflineRetentionDays) => void;
}

export function OfflineRetentionPanel(props: OfflineRetentionPanelProps) {
  const { retentionDays, saving = false, error = null, onSave } = props;
  const [draft, setDraft] = useState<OfflineRetentionDays>(retentionDays);

  useEffect(() => {
    setDraft(retentionDays);
  }, [retentionDays]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSave(draft);
  }

  return (
    <section
      aria-labelledby="offline-retention-heading"
      className="flex h-full flex-col gap-5 rounded-[20px] bg-[var(--surface-soft)] p-6 sm:p-8"
    >
      <div className="flex flex-col gap-1">
        <h3
          id="offline-retention-heading"
          className="m-0 font-display text-[1.5rem] font-normal leading-snug text-[var(--foreground)]"
        >
          Books saved on this device
        </h3>
        <p className="m-0 font-sans text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]">
          Books you&apos;re currently reading always stay saved on this device so they open
          instantly. Other books that are backed up to Google Drive are cleared automatically if
          space runs low or after you haven&apos;t opened them for a while.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-1 flex-col gap-5">
        <fieldset disabled={saving} className="m-0 border-0 p-0">
          <legend className="mb-2.5 font-sans text-[0.875rem] font-medium text-[var(--foreground)]">
            Free up space by removing unopened books after
          </legend>
          <div className="flex flex-wrap gap-2">
            {RETENTION_OPTIONS.map((option) => {
              const selected = draft === option.value;
              return (
                <label
                  key={option.value}
                  className={`inline-flex cursor-pointer items-center justify-center rounded-[12px] px-4 py-2 font-sans text-[0.875rem] font-medium transition-colors select-none focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--ns-accent)] ${
                    selected
                      ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
                      : "bg-[var(--background)] text-[var(--foreground)] hover:bg-[var(--surface-hover)]"
                  } ${saving ? "cursor-default opacity-50" : ""}`}
                >
                  <input
                    type="radio"
                    name="offlineRetentionDays"
                    value={option.value}
                    checked={selected}
                    onChange={() => setDraft(option.value)}
                    className="sr-only"
                  />
                  <span>{option.label}</span>
                </label>
              );
            })}
          </div>
        </fieldset>

        {error && (
          <p
            role="alert"
            className="m-0 rounded-[12px] bg-[var(--destructive-soft)] px-4 py-3 font-sans text-[0.875rem] text-[var(--destructive)]"
          >
            {error}
          </p>
        )}

        <div className="mt-auto flex items-center justify-start">
          <Button type="submit" disabled={saving || draft === retentionDays}>
            {saving ? "Saving…" : "Save preference"}
          </Button>
        </div>
      </form>
    </section>
  );
}
