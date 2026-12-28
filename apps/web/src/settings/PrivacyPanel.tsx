import type { PrivacySettings, UpdatePrivacySettingsRequest } from "@lector/contracts";
import { type FormEvent, useEffect, useState } from "react";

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
    label: "personalizedHome",
    description: "Use your selected interests and reading progress to personalize the Home view.",
  },
  {
    key: "includeAiHistoryInExport",
    label: "includeAiHistoryInExport",
    description: "Include saved AI history entries when generating a data export ZIP.",
  },
  {
    key: "minimalDiagnosticsOnly",
    label: "minimalDiagnosticsOnly",
    description: "Restrict diagnostic events to essential reliability checks only.",
  },
  {
    key: "shareAnonymousCrashReports",
    label: "shareAnonymousCrashReports",
    description: "Allow anonymous crash reports to help fix reader bugs.",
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
    <section aria-labelledby="privacy-panel-heading">
      <h3 id="privacy-panel-heading">Privacy settings</h3>
      <form onSubmit={handleSubmit}>
        <fieldset disabled={saving}>
          <legend>Privacy preferences</legend>
          <ul>
            {PRIVACY_FIELDS.map((field) => (
              <li key={field.key}>
                <label>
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
                  />{" "}
                  <strong>{field.label}</strong>
                </label>
                <p>{field.description}</p>
              </li>
            ))}
          </ul>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <button type="submit" disabled={saving}>
          {saving ? "Saving..." : "Save privacy settings"}
        </button>
      </form>
    </section>
  );
}
