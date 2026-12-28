import type { PrivacySettings, UpdatePrivacySettingsRequest } from "@lector/contracts";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button.js";

export interface PrivacyPanelProps {
  readonly settings: PrivacySettings;
  readonly saving?: boolean;
  readonly error?: string | null;
  readonly onSave: (patch: UpdatePrivacySettingsRequest) => void;
}

const PRIVACY_FIELDS: ReadonlyArray<{
  readonly key: keyof PrivacySettings;
  readonly label: string;
  readonly description: string;
}> = [
  {
    key: "personalizedHome",
    label: "Personalized home screen",
    description:
      "Tailor your Home screen using your favorite topics and what you're currently reading.",
  },
  {
    key: "includeAiHistoryInExport",
    label: "Include AI lookup history in downloads",
    description:
      "When you download a copy of your data, also include words and passages you asked AI to explain or translate.",
  },
  {
    key: "minimalDiagnosticsOnly",
    label: "Essential checks only",
    description:
      "Only collect the bare minimum technical info needed to keep Lector running reliably.",
  },
  {
    key: "shareAnonymousCrashReports",
    label: "Share anonymous crash reports",
    description:
      "If something breaks, send an anonymous report (with no personal info or book content) to help us fix it.",
  },
];

export function PrivacyPanel(props: PrivacyPanelProps) {
  const { settings, saving = false, error = null, onSave } = props;
  const [draft, setDraft] = useState<PrivacySettings>(settings);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSave(draft);
  }

  return (
    <section
      aria-labelledby="privacy-panel-heading"
      className="flex h-full flex-col gap-5 rounded-[20px] bg-[var(--surface-soft)] p-6 sm:p-8"
    >
      <div className="flex flex-col gap-1">
        <h3
          id="privacy-panel-heading"
          className="m-0 font-display text-[1.5rem] font-normal leading-snug text-[var(--foreground)]"
        >
          Privacy
        </h3>
        <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
          Decide what Lector uses to personalize your experience and what gets shared.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-1 flex-col gap-6">
        <fieldset disabled={saving} className="m-0 border-0 p-0">
          <legend className="sr-only">Privacy preferences</legend>
          <ul className="m-0 flex list-none flex-col divide-y divide-[var(--border)] p-0">
            {PRIVACY_FIELDS.map((field) => (
              <li key={field.key} className="py-4 first:pt-1 last:pb-1">
                <label className="group flex cursor-pointer items-start justify-between gap-6">
                  <span className="flex flex-col gap-1">
                    <strong className="font-sans text-[0.9375rem] font-medium text-[var(--foreground)]">
                      {field.label}
                    </strong>
                    <span className="font-sans text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]">
                      {field.description}
                    </span>
                  </span>
                  <span className="relative mt-0.5 inline-flex shrink-0 items-center">
                    <input
                      type="checkbox"
                      name={field.key}
                      checked={draft[field.key]}
                      onChange={(event) =>
                        setDraft((current) => ({
                          ...current,
                          [field.key]: event.target.checked,
                        }))
                      }
                      className="peer sr-only"
                    />
                    <span
                      aria-hidden="true"
                      className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full bg-[var(--dot-inactive)] transition-colors duration-150 after:absolute after:left-[3px] after:size-[18px] after:rounded-full after:bg-white after:shadow-xs after:transition-transform after:duration-150 after:content-[''] peer-checked:bg-[var(--primary)] peer-checked:after:translate-x-5 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--ns-accent)] peer-disabled:opacity-50 dark:after:bg-[var(--foreground)] dark:peer-checked:after:bg-[var(--primary-foreground)]"
                    />
                  </span>
                </label>
              </li>
            ))}
          </ul>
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
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </form>
    </section>
  );
}
