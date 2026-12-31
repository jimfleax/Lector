import { useCallback, useEffect, useState } from "react";
import { DEFAULT_LOADER_LOW_BATTERY_THRESHOLD } from "@/lib/screen-awake-loader-prefs.js";
import { useScreenAwakeLoaderPrefs } from "@/lib/useLoaderWakeLock.js";
import {
  type ScreenAwakePrefs,
  readStoredScreenAwakePrefs,
  subscribeScreenAwakePrefs,
  updateStoredScreenAwakePrefs,
} from "@/reader/screen-awake-prefs.js";
import { SettingsCard, SettingsSwitchRow } from "./SettingsPrimitives.js";

export interface ScreenAwakeSettingsPanelProps {
  readonly supported?: boolean | undefined;
  readonly keepAwakeWhileLoading?: boolean | undefined;
  readonly keepAwakeWhileReading?: boolean | undefined;
  readonly batteryLevel?: number | null | undefined;
  readonly batteryCharging?: boolean | null | undefined;
  readonly onChangeKeepAwakeWhileLoading?: ((enabled: boolean) => void) | undefined;
  readonly onChangeKeepAwakeWhileReading?: ((enabled: boolean) => void) | undefined;
}

interface PanelViewProps {
  readonly supported: boolean;
  readonly keepAwakeWhileLoading: boolean;
  readonly keepAwakeWhileReading: boolean;
  readonly batteryLevel: number | null;
  readonly batteryCharging: boolean | null;
  readonly onLoadingChange: (enabled: boolean) => void;
  readonly onReadingChange: (enabled: boolean) => void;
}

function ScreenAwakePanelView({
  supported,
  keepAwakeWhileLoading,
  keepAwakeWhileReading,
  batteryLevel,
  batteryCharging,
  onLoadingChange,
  onReadingChange,
}: PanelViewProps) {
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
    <SettingsCard headingId="screen-awake-settings-heading" className="h-auto">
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
        <SettingsSwitchRow
          id="settings-keep-awake-loading"
          name="keepAwakeWhileLoading"
          label="Keep screen on while loading"
          description="Prevents your screen from dimming during startup, downloads, and page loads. Automatically turns off when unplugged below 20% battery."
          checked={keepAwakeWhileLoading}
          onCheckedChange={onLoadingChange}
        />

        <SettingsSwitchRow
          id="settings-keep-awake-reading"
          name="keepAwakeWhileReading"
          label="Keep screen on while reading"
          description="Stops your screen from dimming during active reading sessions. You can also adjust idle timeout in the reader display settings."
          checked={keepAwakeWhileReading}
          onCheckedChange={onReadingChange}
        />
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
    </SettingsCard>
  );
}

function UncontrolledScreenAwakeSettingsPanel(props: ScreenAwakeSettingsPanelProps) {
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

  return (
    <ScreenAwakePanelView
      supported={supportedProp ?? snapshot.supported}
      keepAwakeWhileLoading={keepAwakeWhileLoadingProp ?? loaderPrefs.keepAwakeWhileLoading}
      keepAwakeWhileReading={keepAwakeWhileReadingProp ?? readingPrefs.enabled}
      batteryLevel={batteryLevelProp !== undefined ? batteryLevelProp : snapshot.batteryLevel}
      batteryCharging={
        batteryChargingProp !== undefined ? batteryChargingProp : snapshot.batteryCharging
      }
      onLoadingChange={handleLoadingChange}
      onReadingChange={handleReadingChange}
    />
  );
}

export function ScreenAwakeSettingsPanel(props: ScreenAwakeSettingsPanelProps) {
  const isFullyControlled =
    props.supported !== undefined &&
    props.keepAwakeWhileLoading !== undefined &&
    props.keepAwakeWhileReading !== undefined &&
    props.batteryLevel !== undefined &&
    props.batteryCharging !== undefined;

  if (isFullyControlled) {
    return (
      <ScreenAwakePanelView
        supported={props.supported}
        keepAwakeWhileLoading={props.keepAwakeWhileLoading}
        keepAwakeWhileReading={props.keepAwakeWhileReading}
        batteryLevel={props.batteryLevel}
        batteryCharging={props.batteryCharging}
        onLoadingChange={props.onChangeKeepAwakeWhileLoading ?? (() => undefined)}
        onReadingChange={props.onChangeKeepAwakeWhileReading ?? (() => undefined)}
      />
    );
  }

  return <UncontrolledScreenAwakeSettingsPanel {...props} />;
}
