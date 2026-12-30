import type { DiscoveryInterest } from "@lector/contracts";
import { Check, X } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "../components/ui/button.js";
import { useContextMenu } from "../components/ui/context-menu.js";
import { cn } from "../lib/utils.js";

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

  const { openContextMenu } = useContextMenu();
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
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-4 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:gap-5 sm:rounded-[20px] sm:p-8"
    >
      <fieldset disabled={saving} className="m-0 flex flex-col gap-4 border-0 p-0">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <legend className="p-0 font-sans text-[0.8125rem] font-medium tracking-[0.01em] text-[var(--muted-foreground)]">
            Reading interests
          </legend>
          {draftIds.length > 0 && (
            <span className="font-sans text-[0.75rem] text-[var(--muted-foreground)] tabular-nums">
              {draftIds.length} selected
            </span>
          )}
        </div>

        {taxonomy.length === 0 ? (
          <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
            No reading interests are available right now.
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-wrap gap-x-2 gap-y-2.5 p-0 sm:gap-2">
            {taxonomy.map((interest) => {
              const checked = selectedSet.has(interest.id);
              return (
                <li key={interest.id}>
                  <label
                    onContextMenu={(event) =>
                      openContextMenu(event, {
                        label: interest.label,
                        items: [
                          {
                            kind: "action",
                            id: `interest-toggle-${interest.id}`,
                            label: checked ? "Deselect interest" : "Select interest",
                            icon: checked ? (
                              <X className="size-4" strokeWidth={1.75} />
                            ) : (
                              <Check className="size-4" strokeWidth={1.75} />
                            ),
                            disabled: saving,
                            onSelect: () => handleToggle(interest.id, !checked),
                          },
                        ],
                      })
                    }
                    className={cn(
                      "touch-hit inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1.5 sm:gap-1.5 sm:px-3.5 sm:py-2",
                      "font-sans text-[0.8125rem] font-medium select-none",
                      "transition-[background-color,color,opacity] duration-150",
                      "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--ns-accent)]",
                      "has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50",
                      checked
                        ? "bg-[var(--sidebar-active)] text-[var(--sidebar-active-fg)]"
                        : "bg-[var(--background)] text-[var(--foreground)] hover:bg-[var(--surface-hover)]",
                    )}
                  >
                    <input
                      type="checkbox"
                      name="interests"
                      value={interest.id}
                      checked={checked}
                      onChange={(event) => handleToggle(interest.id, event.target.checked)}
                      className="sr-only"
                    />
                    <span>{interest.label}</span>
                    <span
                      className={cn(
                        "text-[0.75rem] font-normal",
                        checked
                          ? "text-[var(--sidebar-active-fg)]/75"
                          : "text-[var(--muted-foreground)]",
                      )}
                    >
                      ({interest.category})
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </fieldset>

      {error && (
        <p
          role="alert"
          className="m-0 rounded-[12px] bg-[var(--destructive-soft)] px-3.5 py-2.5 font-sans text-[0.8125rem] text-[var(--destructive)]"
        >
          {error}
        </p>
      )}

      <div className="flex items-center justify-end">
        <Button type="submit" size="sm" disabled={saving}>
          {saving ? "Saving..." : "Save interests"}
        </Button>
      </div>
    </form>
  );
}
