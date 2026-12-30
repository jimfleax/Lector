import { useCallback, useEffect, useState } from "react";
import { Switch } from "@/components/ui/switch.js";
import { useScreenAwakeLoaderPrefs } from "@/lib/useLoaderWakeLock.js";
import { DEFAULT_LOADER_LOW_BATTERY_THRESHOLD } from "@/lib/screen-awake-loader-prefs.js";
import {
  type ScreenAwakePrefs,
  readStoredScreenAwakePrefs,
  subscribeScreenAwakePrefs,
  updateStoredScreenAwakePrefs,
} from "@/reader/screen-awake-prefs.js";

export interface ScreenAwakeSettingsPanelProps {
  readonly supported?: boolean | undefined;
  readonly keepAwakeWhileLoading?: boolean | undefined;
  readonly keepAwakeWhileReading?: boolean | undefined;
  readonly batteryLevel?: number | null | undefined;
  readonly batteryCharging?: boolean | null | undefined;
  readonly onChangeKeepAwakeWhileLoading?: ((enabled: boolean) => void) | undefined;
  readonly onChangeKeepAwakeWhileReading?: ((enabled: boolean) => void) | undefined;
}

export function ScreenAwakeSettingsPanel(props: ScreenAwakeSettingsPanelProps) {
  const {
    supported: supportedProp,
    keepAwakeWhileLoading: keepAwakeWhileLoadingProp,
    keepAwakeWhileReading: keepAwakeWhileReadingProp,
    batteryLevel: batteryLevelProp,
    batteryCharging: batteryChargingProp,
    onChangeKeepAwakeWhileLoading,
    onChangeKeepAwakeWhileReading,
  } = props;

  const { prefs: loaderPrefs, setKeepAwakeWhileLoading, snapshot } = useScreenAwakeLoaderPrefs();
  const [readingPrefs, setReadingPrefs] = useState<ScreenAwakePrefs>(() =>
    readStoredScreenAwakePrefs(),
  );

  useEffect(() => {
    const syncReadingPrefs = (next: ScreenAwakePrefs) => {
      setReadingPrefs((prev) =>
        prev.enabled === next.enabled &&
        prev.hasAsked === next.hasAsked &&
        prev.autoReleaseOnIdle === next.autoReleaseOnIdle &&
        prev.idleTimeoutMinutes === next.idleTimeoutMinutes
          ? prev
          : next,
      );
    };
    const unsubscribe = subscribeScreenAwakePrefs(syncReadingPrefs);
    syncReadingPrefs(readStoredScreenAwakePrefs());
    return unsubscribe;
  }, []);

  const supported = supportedProp ?? snapshot.supported;
  const keepAwakeWhileLoading = keepAwakeWhileLoadingProp ?? loaderPrefs.keepAwakeWhileLoading;
  const keepAwakeWhileReading = keepAwakeWhileReadingProp ?? readingPrefs.enabled;
  const batteryLevel = batteryLevelProp !== undefined ? batteryLevelProp : snapshot.batteryLevel;
  const batteryCharging =
    batteryChargingProp !== undefined ? batteryChargingProp : snapshot.batteryCharging;

  const handleLoadingChange = useCallback(
    (enabled: boolean) => {
      if (onChangeKeepAwakeWhileLoading) {
        onChangeKeepAwakeWhileLoading(enabled);
        return;
      }
      setKeepAwakeWhileLoading(enabled);
    },
    [onChangeKeepAwakeWhileLoading, setKeepAwakeWhileLoading],
  );

  const handleReadingChange = useCallback(
    (enabled: boolean) => {
      if (onChangeKeepAwakeWhileReading) {
        onChangeKeepAwakeWhileReading(enabled);
        return;
      }
      const next = updateStoredScreenAwakePrefs({ enabled, hasAsked: true });
      setReadingPrefs(next);
    },
    [onChangeKeepAwakeWhileReading],
  );

  const pausedForLowBattery =
    supported &&
    batteryCharging === false &&
    batteryLevel !== null &&
    batteryLevel < DEFAULT_LOADER_LOW_BATTERY_THRESHOLD;

  const statusMessage = !supported
    ? "Not available on this device or browser."
    : pausedForLowBattery
      ? `Paused to save battery (${Math.round(batteryLevel * 100)}%).`
      : null;

  return (
    <section
      aria-labelledby="screen-awake-settings-heading"
      className="flex flex-col gap-4 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:gap-5 sm:rounded-[20px] sm:p-8"
    >
      <div className="flex flex-col gap-1">
        <h3
          id="screen-awake-settings-heading"
          className="m-0 font-display text-[1.25rem] font-normal leading-snug text-[var(--foreground)] sm:text-[1.5rem]"
        >
          Screen awake
        </h3>
        <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
          Control whether Lector keeps your screen on while loading or reading.
        </p>
      </div>

      <div className="flex flex-col gap-4 sm:gap-5">
        <div className="flex items-start justify-between gap-4 sm:gap-6">
          <label
            htmlFor="settings-keep-awake-loading"
            className="flex flex-1 cursor-pointer flex-col gap-1"
          >
            <strong className="font-sans text-[0.9375rem] font-medium text-[var(--foreground)]">
              Keep screen on while loading
            </strong>
            <span className="font-sans text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]">
              Prevents your screen from dimming during startup, downloads, and page loads.
              Automatically turns off when unplugged below 20% battery.
            </span>
          </label>
          <Switch
            id="settings-keep-awake-loading"
            name="keepAwakeWhileLoading"
            checked={keepAwakeWhileLoading}
            onCheckedChange={handleLoadingChange}
            className="mt-0.5 shrink-0"
          />
        </div>

        <div className="flex items-start justify-between gap-4 sm:gap-6">
          <label
            htmlFor="settings-keep-awake-reading"
            className="flex flex-1 cursor-pointer flex-col gap-1"
          >
            <strong className="font-sans text-[0.9375rem] font-medium text-[var(--foreground)]">
              Keep screen on while reading
            </strong>
            <span className="font-sans text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]">
              Stops your screen from dimming during active reading sessions. You can also adjust
              idle timeout in the reader display settings.
            </span>
          </label>
          <Switch
            id="settings-keep-awake-reading"
            name="keepAwakeWhileReading"
            checked={keepAwakeWhileReading}
            onCheckedChange={handleReadingChange}
            className="mt-0.5 shrink-0"
          />
        </div>
      </div>

      {statusMessage && (
        <p
          role="status"
          aria-live="polite"
          className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)] tabular-nums"
        >
          {statusMessage}
        </p>
      )}
    </section>
  );
}
