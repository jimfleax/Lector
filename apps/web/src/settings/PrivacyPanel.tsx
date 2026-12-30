import type { PrivacySettings, UpdatePrivacySettingsRequest } from "@lector/contracts";
import { Save } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button.js";
import { shouldAllowNativeContextMenu, useContextMenu } from "@/components/ui/context-menu.js";
import { Switch } from "@/components/ui/switch.js";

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
  const { openContextMenu } = useContextMenu();

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const isDirty = PRIVACY_FIELDS.some((field) => draft[field.key] !== settings[field.key]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSave(draft);
  }

  return (
    <section
      aria-labelledby="privacy-panel-heading"
      onContextMenu={(event) => {
        if (shouldAllowNativeContextMenu(event.target)) {
          return;
        }
        openContextMenu(event, {
          label: "Privacy",
          items: [
            {
              kind: "action",
              id: "privacy-save-settings",
              label: "Save privacy settings",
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
          id="privacy-panel-heading"
          className="m-0 font-display text-[1.25rem] font-normal leading-snug text-[var(--foreground)] sm:text-[1.5rem]"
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
            {PRIVACY_FIELDS.map((field) => {
              const id = `privacy-${field.key}`;
              return (
                <li key={field.key} className="py-4 first:pt-1 last:pb-1">
                  <div className="flex items-start justify-between gap-4 sm:gap-6">
                    <label htmlFor={id} className="flex flex-1 cursor-pointer flex-col gap-1">
                      <strong className="font-sans text-[0.9375rem] font-medium text-[var(--foreground)]">
                        {field.label}
                      </strong>
                      <span className="font-sans text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]">
                        {field.description}
                      </span>
                    </label>
                    <Switch
                      id={id}
                      name={field.key}
                      data-field={field.key}
                      checked={draft[field.key]}
                      disabled={saving}
                      onCheckedChange={(checked) =>
                        setDraft((current) => ({
                          ...current,
                          [field.key]: checked,
                        }))
                      }
                      className="mt-0.5 shrink-0"
                    />
                  </div>
                </li>
              );
            })}
          </ul>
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
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </form>
    </section>
  );
}
