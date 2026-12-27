import type { ReadingGoal, UpsertReadingGoalRequest } from "@lector/contracts";
import { type FormEvent, useEffect, useState } from "react";

export interface GoalsEditorProps {
  readonly goals: ReadingGoal | null;
  readonly saving?: boolean;
  readonly errorMessage?: string | null;
  readonly onSave: (input: UpsertReadingGoalRequest) => Promise<ReadingGoal | null> | void;
}

function toInputValue(value: number | undefined): string {
  return value !== undefined ? String(value) : "";
}

function parseOptionalInt(
  raw: string,
  fieldName: string,
  min: number,
  max: number,
  hadPrevious: boolean,
): { value: number | null | undefined; error: string | null } {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { value: hadPrevious ? null : undefined, error: null };
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    return {
      value: undefined,
      error: `${fieldName} must be an integer between ${min} and ${max}.`,
    };
  }
  return { value: parsed, error: null };
}

export function GoalsEditor(props: GoalsEditorProps) {
  const { goals, saving = false, errorMessage = null, onSave } = props;

  const [dailyTargetMinutes, setDailyTargetMinutes] = useState(
    toInputValue(goals?.dailyTargetMinutes),
  );
  const [weeklyTargetMinutes, setWeeklyTargetMinutes] = useState(
    toInputValue(goals?.weeklyTargetMinutes),
  );
  const [dailyTargetPages, setDailyTargetPages] = useState(toInputValue(goals?.dailyTargetPages));
  const [weeklyTargetPages, setWeeklyTargetPages] = useState(
    toInputValue(goals?.weeklyTargetPages),
  );
  const [timezone, setTimezone] = useState(goals?.timezone ?? "");
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    setDailyTargetMinutes(toInputValue(goals?.dailyTargetMinutes));
    setWeeklyTargetMinutes(toInputValue(goals?.weeklyTargetMinutes));
    setDailyTargetPages(toInputValue(goals?.dailyTargetPages));
    setWeeklyTargetPages(toInputValue(goals?.weeklyTargetPages));
    setTimezone(goals?.timezone ?? "");
  }, [goals]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setValidationError(null);

    const dm = parseOptionalInt(
      dailyTargetMinutes,
      "dailyTargetMinutes",
      1,
      1440,
      goals?.dailyTargetMinutes !== undefined,
    );
    if (dm.error) {
      setValidationError(dm.error);
      return;
    }

    const wm = parseOptionalInt(
      weeklyTargetMinutes,
      "weeklyTargetMinutes",
      1,
      10080,
      goals?.weeklyTargetMinutes !== undefined,
    );
    if (wm.error) {
      setValidationError(wm.error);
      return;
    }

    const dp = parseOptionalInt(
      dailyTargetPages,
      "dailyTargetPages",
      1,
      10000,
      goals?.dailyTargetPages !== undefined,
    );
    if (dp.error) {
      setValidationError(dp.error);
      return;
    }

    const wp = parseOptionalInt(
      weeklyTargetPages,
      "weeklyTargetPages",
      1,
      70000,
      goals?.weeklyTargetPages !== undefined,
    );
    if (wp.error) {
      setValidationError(wp.error);
      return;
    }

    const trimmedTimezone = timezone.trim();
    const payload: UpsertReadingGoalRequest = {
      ...(dm.value !== undefined ? { dailyTargetMinutes: dm.value } : {}),
      ...(wm.value !== undefined ? { weeklyTargetMinutes: wm.value } : {}),
      ...(dp.value !== undefined ? { dailyTargetPages: dp.value } : {}),
      ...(wp.value !== undefined ? { weeklyTargetPages: wp.value } : {}),
      ...(trimmedTimezone !== "" ? { timezone: trimmedTimezone } : {}),
    };

    void onSave(payload);
  };

  return (
    <section aria-label="Reading Goals">
      <h3>Reading Goals</h3>

      {(validationError ?? errorMessage) !== null && (
        <div role="alert">{validationError ?? errorMessage}</div>
      )}

      <form onSubmit={handleSubmit}>
        <div>
          <label htmlFor="goal-dailyTargetMinutes">Daily target (minutes)</label>
          <input
            id="goal-dailyTargetMinutes"
            name="dailyTargetMinutes"
            type="number"
            min={1}
            max={1440}
            step={1}
            value={dailyTargetMinutes}
            disabled={saving}
            onChange={(event) => setDailyTargetMinutes(event.target.value)}
          />
        </div>

        <div>
          <label htmlFor="goal-weeklyTargetMinutes">Weekly target (minutes)</label>
          <input
            id="goal-weeklyTargetMinutes"
            name="weeklyTargetMinutes"
            type="number"
            min={1}
            max={10080}
            step={1}
            value={weeklyTargetMinutes}
            disabled={saving}
            onChange={(event) => setWeeklyTargetMinutes(event.target.value)}
          />
        </div>

        <div>
          <label htmlFor="goal-dailyTargetPages">Daily target (pages)</label>
          <input
            id="goal-dailyTargetPages"
            name="dailyTargetPages"
            type="number"
            min={1}
            max={10000}
            step={1}
            value={dailyTargetPages}
            disabled={saving}
            onChange={(event) => setDailyTargetPages(event.target.value)}
          />
        </div>

        <div>
          <label htmlFor="goal-weeklyTargetPages">Weekly target (pages)</label>
          <input
            id="goal-weeklyTargetPages"
            name="weeklyTargetPages"
            type="number"
            min={1}
            max={70000}
            step={1}
            value={weeklyTargetPages}
            disabled={saving}
            onChange={(event) => setWeeklyTargetPages(event.target.value)}
          />
        </div>

        <div>
          <label htmlFor="goal-timezone">Timezone</label>
          <input
            id="goal-timezone"
            name="timezone"
            type="text"
            maxLength={64}
            placeholder="UTC"
            value={timezone}
            disabled={saving}
            onChange={(event) => setTimezone(event.target.value)}
          />
        </div>

        <button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save goals"}
        </button>
      </form>
    </section>
  );
}
