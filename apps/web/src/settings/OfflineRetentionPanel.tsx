import type { OfflineRetentionDays } from "@lector/contracts";
import { Save } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button.js";
import { shouldAllowNativeContextMenu, useContextMenu } from "@/components/ui/context-menu.js";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group.js";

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
  const { openContextMenu } = useContextMenu();

  useEffect(() => {
    setDraft(retentionDays);
  }, [retentionDays]);

  const isDirty = draft !== retentionDays;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSave(draft);
  }

  return (
    <section
      aria-labelledby="offline-retention-heading"
      onContextMenu={(event) => {
        if (shouldAllowNativeContextMenu(event.target)) {
          return;
        }
        openContextMenu(event, {
          label: "Offline retention",
          items: [
            {
              kind: "action",
              id: "offline-retention-save",
              label: "Save retention setting",
              icon: <Save className="size-4" strokeWidth={1.9} />,
              disabled: saving || !isDirty,
              onSelect: () => onSave(draft),
            },
          ],
        });
      }}
      className="flex h-full flex-col gap-4 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:gap-5 sm:rounded-[20px] sm:p-8"
    >
      <div className="flex flex-col gap-1">
        <h3
          id="offline-retention-heading"
          className="m-0 font-display text-[1.25rem] font-normal leading-snug text-[var(--foreground)] sm:text-[1.5rem]"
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
          <RadioGroup
            name="offlineRetentionDays"
            value={String(draft)}
            disabled={saving}
            onValueChange={(value) => {
              const parsed = Number(value) as OfflineRetentionDays;
              if (RETENTION_OPTIONS.some((option) => option.value === parsed)) {
                setDraft(parsed);
              }
            }}
          >
            {RETENTION_OPTIONS.map((option) => (
              <RadioGroupItem key={option.value} value={String(option.value)}>
                {option.label}
              </RadioGroupItem>
            ))}
          </RadioGroup>
        </fieldset>

        {error && (
          <p
            role="alert"
            data-selectable="true"
            className="select-text m-0 rounded-[12px] bg-[var(--destructive-soft)] px-4 py-3 font-sans text-[0.875rem] text-[var(--destructive)]"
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
