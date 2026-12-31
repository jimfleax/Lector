import type { ReadingGoal, UpsertReadingGoalRequest } from "@lector/contracts";
import { RotateCcw, Save } from "lucide-react";
import { type FormEvent, useEffect, useId, useMemo, useState } from "react";
import { Button } from "../components/ui/button.js";
import { shouldAllowNativeContextMenu, useContextMenu } from "../components/ui/context-menu.js";
import { Input } from "../components/ui/input.js";
import { Reveal } from "../components/ui/motion-primitives.js";

export interface GoalsEditorProps {
  readonly goals: ReadingGoal | null;
  readonly saving?: boolean;
  readonly errorMessage?: string | null;
  readonly onSave:
    | ((input: UpsertReadingGoalRequest) => Promise<ReadingGoal | null>)
    | ((input: UpsertReadingGoalRequest) => void);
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
      error: `${fieldName} must be a whole number between ${min} and ${max}.`,
    };
  }
  return { value: parsed, error: null };
}

const COMMON_TIME_ZONES: readonly string[] = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Toronto",
  "America/Sao_Paulo",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Madrid",
  "Europe/Amsterdam",
  "Asia/Kolkata",
  "Asia/Dubai",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Asia/Shanghai",
  "Australia/Sydney",
  "Pacific/Auckland",
];

function buildGoalsPayload(
  dailyTargetMinutes: string,
  weeklyTargetMinutes: string,
  dailyTargetPages: string,
  weeklyTargetPages: string,
  timezone: string,
  goals: ReadingGoal | null,
): { payload: UpsertReadingGoalRequest | null; error: string | null } {
  const dm = parseOptionalInt(
    dailyTargetMinutes,
    "Daily minutes",
    1,
    1440,
    goals?.dailyTargetMinutes !== undefined,
  );
  if (dm.error) return { payload: null, error: dm.error };

  const wm = parseOptionalInt(
    weeklyTargetMinutes,
    "Weekly minutes",
    1,
    10080,
    goals?.weeklyTargetMinutes !== undefined,
  );
  if (wm.error) return { payload: null, error: wm.error };

  const dp = parseOptionalInt(
    dailyTargetPages,
    "Daily pages",
    1,
    10000,
    goals?.dailyTargetPages !== undefined,
  );
  if (dp.error) return { payload: null, error: dp.error };

  const wp = parseOptionalInt(
    weeklyTargetPages,
    "Weekly pages",
    1,
    70000,
    goals?.weeklyTargetPages !== undefined,
  );
  if (wp.error) return { payload: null, error: wp.error };

  const trimmedTimezone = timezone.trim();
  return {
    error: null,
    payload: {
      ...(dm.value !== undefined ? { dailyTargetMinutes: dm.value } : {}),
      ...(wm.value !== undefined ? { weeklyTargetMinutes: wm.value } : {}),
      ...(dp.value !== undefined ? { dailyTargetPages: dp.value } : {}),
      ...(wp.value !== undefined ? { weeklyTargetPages: wp.value } : {}),
      ...(trimmedTimezone !== "" ? { timezone: trimmedTimezone } : {}),
    },
  };
}

export function GoalsEditor(props: GoalsEditorProps) {
  const { goals, saving = false, errorMessage = null, onSave } = props;
  const tzListId = useId();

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
  const { openContextMenu } = useContextMenu();

  useEffect(() => {
    setDailyTargetMinutes(toInputValue(goals?.dailyTargetMinutes));
    setWeeklyTargetMinutes(toInputValue(goals?.weeklyTargetMinutes));
    setDailyTargetPages(toInputValue(goals?.dailyTargetPages));
    setWeeklyTargetPages(toInputValue(goals?.weeklyTargetPages));
    setTimezone(goals?.timezone ?? "");
  }, [goals]);

  const payloadResult = useMemo(
    () =>
      buildGoalsPayload(
        dailyTargetMinutes,
        weeklyTargetMinutes,
        dailyTargetPages,
        weeklyTargetPages,
        timezone,
        goals,
      ),
    [dailyTargetMinutes, dailyTargetPages, goals, timezone, weeklyTargetMinutes, weeklyTargetPages],
  );

  const handleReset = () => {
    setValidationError(null);
    setDailyTargetMinutes(toInputValue(goals?.dailyTargetMinutes));
    setWeeklyTargetMinutes(toInputValue(goals?.weeklyTargetMinutes));
    setDailyTargetPages(toInputValue(goals?.dailyTargetPages));
    setWeeklyTargetPages(toInputValue(goals?.weeklyTargetPages));
    setTimezone(goals?.timezone ?? "");
  };

  const submitGoals = () => {
    setValidationError(null);
    if (payloadResult.error || !payloadResult.payload) {
      setValidationError(payloadResult.error);
      return;
    }
    const payload = payloadResult.payload;
    void Promise.resolve()
      .then(async () => {
        await onSave(payload);
      })
      .catch(() => {
        setValidationError("Couldn't save your goals right now. Please try again.");
      });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submitGoals();
  };

  const activeError = validationError ?? errorMessage;
  const canSaveFromMenu = !saving && payloadResult.error === null;

  return (
    <Reveal duration={0.34} yOffset={6}>
      <section
        aria-label="Reading Goals"
        onContextMenu={(event) => {
          if (shouldAllowNativeContextMenu(event.target)) {
            return;
          }
          openContextMenu(event, {
            label: "Reading Goals",
            items: [
              {
                kind: "action",
                id: "goals-save",
                label: "Save goals",
                icon: <Save className="size-4" strokeWidth={1.9} />,
                disabled: !canSaveFromMenu,
                onSelect: submitGoals,
              },
              {
                kind: "action",
                id: "goals-reset",
                label: "Reset fields",
                icon: <RotateCcw className="size-4" strokeWidth={1.9} />,
                disabled: saving,
                onSelect: handleReset,
              },
            ],
          });
        }}
        className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:gap-6 sm:rounded-[20px] sm:p-8"
      >
        <div>
          <h3
            className="m-0 font-normal leading-[1.15] tracking-[-0.015em] text-[var(--foreground)]"
            style={{
              fontFamily: "var(--font-display)",
              fontSize: "clamp(1.2rem, 2vw, 1.65rem)",
            }}
          >
            Reading Goals
          </h3>
          <p className="m-0 mt-1 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
            Set gentle daily or weekly targets. Leave any field blank to remove its target.
          </p>
        </div>

        {activeError !== null && (
          <div
            role="alert"
            data-selectable="true"
            className="select-text rounded-[12px] bg-[var(--destructive-soft)] px-4 py-3 font-sans text-[0.875rem] text-[var(--destructive)]"
          >
            {activeError}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4 sm:gap-6">
          <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 sm:gap-y-5 lg:grid-cols-3 xl:grid-cols-5">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="goal-dailyTargetMinutes"
                className="font-sans text-[0.8125rem] font-medium text-[var(--foreground)]"
              >
                Daily target (minutes)
              </label>
              <Input
                id="goal-dailyTargetMinutes"
                name="dailyTargetMinutes"
                type="number"
                min={1}
                max={1440}
                step={1}
                value={dailyTargetMinutes}
                disabled={saving}
                onChange={(event) => setDailyTargetMinutes(event.target.value)}
                className="bg-[var(--background)] tabular-nums"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="goal-weeklyTargetMinutes"
                className="font-sans text-[0.8125rem] font-medium text-[var(--foreground)]"
              >
                Weekly target (minutes)
              </label>
              <Input
                id="goal-weeklyTargetMinutes"
                name="weeklyTargetMinutes"
                type="number"
                min={1}
                max={10080}
                step={1}
                value={weeklyTargetMinutes}
                disabled={saving}
                onChange={(event) => setWeeklyTargetMinutes(event.target.value)}
                className="bg-[var(--background)] tabular-nums"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="goal-dailyTargetPages"
                className="font-sans text-[0.8125rem] font-medium text-[var(--foreground)]"
              >
                Daily target (pages)
              </label>
              <Input
                id="goal-dailyTargetPages"
                name="dailyTargetPages"
                type="number"
                min={1}
                max={10000}
                step={1}
                value={dailyTargetPages}
                disabled={saving}
                onChange={(event) => setDailyTargetPages(event.target.value)}
                className="bg-[var(--background)] tabular-nums"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="goal-weeklyTargetPages"
                className="font-sans text-[0.8125rem] font-medium text-[var(--foreground)]"
              >
                Weekly target (pages)
              </label>
              <Input
                id="goal-weeklyTargetPages"
                name="weeklyTargetPages"
                type="number"
                min={1}
                max={70000}
                step={1}
                value={weeklyTargetPages}
                disabled={saving}
                onChange={(event) => setWeeklyTargetPages(event.target.value)}
                className="bg-[var(--background)] tabular-nums"
              />
            </div>

            <div className="flex flex-col gap-1.5 sm:col-span-2 lg:col-span-1">
              <label
                htmlFor="goal-timezone"
                className="font-sans text-[0.8125rem] font-medium text-[var(--foreground)]"
              >
                Time zone
              </label>
              <Input
                id="goal-timezone"
                name="timezone"
                type="text"
                list={tzListId}
                maxLength={64}
                placeholder="e.g. UTC or America/New_York"
                value={timezone}
                disabled={saving}
                onChange={(event) => setTimezone(event.target.value)}
                className="bg-[var(--background)]"
              />
              <datalist id={tzListId}>
                {COMMON_TIME_ZONES.map((zone) => (
                  <option key={zone} value={zone} />
                ))}
              </datalist>
            </div>
          </div>

          <div>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save goals"}
            </Button>
          </div>
        </form>
      </section>
    </Reveal>
  );
}
