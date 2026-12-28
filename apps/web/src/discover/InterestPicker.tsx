import type { DiscoveryInterest } from "@lector/contracts";
import { type FormEvent, useEffect, useState } from "react";

export interface InterestPickerProps {
  readonly taxonomy: readonly DiscoveryInterest[];
  readonly selectedInterestIds: readonly string[];
  readonly saving?: boolean;
  readonly error?: string | null;
  readonly onToggle?: (interestId: string, selected: boolean) => void;
  readonly onSave: (interestIds: string[]) => void;
}

export function InterestPicker(props: InterestPickerProps) {
  const { taxonomy, selectedInterestIds, saving = false, error = null, onToggle, onSave } = props;

  const [draftIds, setDraftIds] = useState<string[]>(() => [...selectedInterestIds]);

  useEffect(() => {
    setDraftIds([...selectedInterestIds]);
  }, [selectedInterestIds]);

  function handleToggle(interestId: string, checked: boolean) {
    setDraftIds((current) => {
      const next = checked
        ? Array.from(new Set([...current, interestId]))
        : current.filter((id) => id !== interestId);
      return next;
    });
    onToggle?.(interestId, checked);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSave(draftIds);
  }

  const selectedSet = new Set(draftIds);

  return (
    <form onSubmit={handleSubmit}>
      <fieldset disabled={saving}>
        <legend>Reading interests</legend>
        {taxonomy.length === 0 ? (
          <p>No interests available.</p>
        ) : (
          <ul>
            {taxonomy.map((interest) => (
              <li key={interest.id}>
                <label>
                  <input
                    type="checkbox"
                    name="interests"
                    value={interest.id}
                    checked={selectedSet.has(interest.id)}
                    onChange={(event) => handleToggle(interest.id, event.target.checked)}
                  />{" "}
                  <span>{interest.label}</span> <span>({interest.category})</span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <button type="submit" disabled={saving}>
        {saving ? "Saving..." : "Save interests"}
      </button>
    </form>
  );
}
