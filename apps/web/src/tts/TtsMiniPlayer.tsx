import { Moon, Pause, Play, RotateCcw, Settings2, SkipBack, SkipForward, X } from "lucide-react";
import { motion } from "motion/react";
import { Button } from "@/components/ui/button.js";
import { NEO_SWISS_EASE } from "@/components/ui/motion-primitives.js";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover.js";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.js";
import { Separator } from "@/components/ui/separator.js";
import { Slider } from "@/components/ui/slider.js";
import { Switch } from "@/components/ui/switch.js";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group.js";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip.js";
import { cn } from "@/lib/utils.js";
import type { ReaderThemeCssProperties } from "../reader/reader-themes.js";
import { TTS_SLEEP_TIMER_PRESETS, TTS_SPEED_PRESETS } from "./tts-prefs.js";
import type {
  TtsError,
  TtsHighlightMode,
  TtsPlaybackPrefs,
  TtsPlaybackStatus,
  TtsProvider,
  TtsProviderId,
  TtsSleepTimerMode,
  TtsVoice,
} from "./types.js";

export interface TtsMiniPlayerProps {
  readonly status: TtsPlaybackStatus;
  readonly error: TtsError | null;
  readonly providers: readonly TtsProvider[];
  readonly activeProvider: TtsProvider | null;
  readonly voices: readonly TtsVoice[];
  readonly activeVoice: TtsVoice | null;
  readonly prefs: TtsPlaybackPrefs;
  readonly sleepTimerMode: TtsSleepTimerMode;
  readonly sleepRemainingSeconds: number | null;
  readonly currentSentenceIndex: number;
  readonly totalSentences: number;
  readonly themeVars?: ReaderThemeCssProperties | undefined;
  readonly onPlayPause: () => void;
  readonly onPrevSentence: () => void;
  readonly onNextSentence: () => void;
  readonly onStop: () => void;
  readonly onRetry?: (() => void) | undefined;
  readonly onChangeRate: (rate: number) => void;
  readonly onChangeVoiceId: (voiceId: string | undefined) => void;
  readonly onChangeProviderId: (providerId: TtsProviderId) => void;
  readonly onChangeHighlightMode: (mode: TtsHighlightMode) => void;
  readonly onChangeAutoAdvance: (enabled: boolean) => void;
  readonly onChangeKeepScreenAwake: (enabled: boolean) => void;
  readonly onChangeSleepTimer: (mode: TtsSleepTimerMode) => void;
}

export function formatSleepCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function formatRateLabel(rate: number): string {
  const rounded = Math.round(rate * 100) / 100;
  return `${Number.isInteger(rounded) ? rounded.toFixed(1) : rounded}×`;
}

export function TtsMiniPlayer({
  status,
  error,
  providers,
  activeProvider,
  voices,
  activeVoice,
  prefs,
  sleepTimerMode,
  sleepRemainingSeconds,
  currentSentenceIndex,
  totalSentences,
  themeVars,
  onPlayPause,
  onPrevSentence,
  onNextSentence,
  onStop,
  onRetry,
  onChangeRate,
  onChangeVoiceId,
  onChangeProviderId,
  onChangeHighlightMode,
  onChangeAutoAdvance,
  onChangeKeepScreenAwake,
  onChangeSleepTimer,
}: TtsMiniPlayerProps) {
  const isSpeaking = status === "speaking";
  const localVoices = voices.filter((v) => v.localService);
  const remoteVoices = voices.filter((v) => !v.localService);

  return (
    <TooltipProvider delayDuration={300}>
      <motion.div
        role="region"
        aria-label="Read aloud controls"
        initial={{ opacity: 0, y: 10, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{
          opacity: 0,
          y: 8,
          scale: 0.97,
          transition: { duration: 0.14, ease: NEO_SWISS_EASE },
        }}
        transition={{ type: "spring", stiffness: 460, damping: 34, mass: 0.85 }}
        className="pointer-events-auto flex max-w-[calc(100vw-24px)] flex-col items-center gap-2 font-sans text-[var(--reader-ink,var(--popover-foreground))]"
      >
        {error !== null && (
          <div
            role="alert"
            className="flex max-w-full items-center justify-between gap-2 rounded-full border border-[var(--destructive)]/25 bg-[var(--destructive-soft)] px-3.5 py-1.5 text-[0.75rem] text-[var(--destructive)] backdrop-blur-md"
          >
            <span className="truncate">{error.message}</span>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[0.75rem] font-medium text-current underline-offset-2 hover:underline"
              >
                <RotateCcw className="size-3" strokeWidth={2} aria-hidden="true" />
                Retry
              </button>
            )}
          </div>
        )}

        <div className="lector-lookup-popover flex max-w-full items-center gap-0.5 rounded-full border border-[var(--reader-border,var(--border))] bg-[var(--reader-canvas,var(--popover))] px-2 py-1 backdrop-blur-md sm:gap-1">
          {/* Playback transport */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Previous sentence"
                disabled={currentSentenceIndex <= 0}
                onClick={onPrevSentence}
                className="size-7 rounded-full text-[var(--reader-muted)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] pointer-coarse:size-9"
              >
                <SkipBack className="size-3.5" strokeWidth={1.8} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">Previous sentence</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={isSpeaking ? "Pause read aloud" : "Play read aloud"}
                aria-pressed={isSpeaking}
                onClick={onPlayPause}
                className="size-8 rounded-full bg-[var(--reader-accent-soft)] text-[var(--reader-accent)] hover:bg-[var(--reader-accent-soft)]/80 pointer-coarse:size-10"
              >
                {isSpeaking ? (
                  <Pause className="size-3.5 fill-current" strokeWidth={1.8} />
                ) : (
                  <Play className="size-3.5 translate-x-[0.5px] fill-current" strokeWidth={1.8} />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">{isSpeaking ? "Pause" : "Play"}</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Next sentence"
                disabled={totalSentences === 0 || currentSentenceIndex >= totalSentences - 1}
                onClick={onNextSentence}
                className="size-7 rounded-full text-[var(--reader-muted)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] pointer-coarse:size-9"
              >
                <SkipForward className="size-3.5" strokeWidth={1.8} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">Next sentence</TooltipContent>
          </Tooltip>

          <Separator orientation="vertical" className="mx-1 h-4 bg-[var(--reader-border)]" />

          {/* Speed popover */}
          <Popover>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Playback speed ${formatRateLabel(prefs.rate)}`}
                className="h-7 rounded-full px-2 text-[0.75rem] font-medium tabular-nums text-[var(--reader-ink)] hover:bg-[var(--reader-surface)] pointer-coarse:min-h-9"
              >
                {formatRateLabel(prefs.rate)}
              </Button>
            </PopoverTrigger>
            <PopoverContent
              side="top"
              align="center"
              sideOffset={10}
              style={themeVars}
              className="flex w-60 flex-col gap-3 rounded-[14px] border-[var(--reader-border)] bg-[var(--reader-canvas)] p-3.5 text-[var(--reader-ink)]"
            >
              <div className="flex items-center justify-between">
                <span className="text-[0.75rem] font-semibold uppercase tracking-[0.06em] text-[var(--reader-muted)]">
                  Speed
                </span>
                <span className="text-[0.8125rem] font-medium tabular-nums">
                  {formatRateLabel(prefs.rate)}
                </span>
              </div>
              <Slider
                aria-label="Playback speed"
                min={0.5}
                max={2.5}
                step={0.05}
                value={[prefs.rate]}
                onValueChange={([next]) => {
                  if (typeof next === "number" && Number.isFinite(next)) {
                    onChangeRate(next);
                  }
                }}
              />
              <div className="flex flex-wrap gap-1">
                {TTS_SPEED_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => onChangeRate(preset)}
                    className={cn(
                      "cursor-pointer rounded-full border-0 px-2 py-1 text-[0.6875rem] font-medium tabular-nums transition-colors",
                      Math.abs(prefs.rate - preset) < 0.01
                        ? "bg-[var(--reader-accent-soft)] text-[var(--reader-accent)]"
                        : "bg-[var(--reader-surface)] text-[var(--reader-muted)] hover:text-[var(--reader-ink)]",
                    )}
                  >
                    {formatRateLabel(preset)}
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>

          {/* Sleep timer popover */}
          <Popover>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="Sleep timer"
                aria-pressed={sleepTimerMode !== "off"}
                className={cn(
                  "h-7 gap-1 rounded-full px-2 text-[0.75rem] tabular-nums pointer-coarse:min-h-9",
                  sleepTimerMode !== "off"
                    ? "bg-[var(--reader-accent-soft)] text-[var(--reader-accent)]"
                    : "text-[var(--reader-muted)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)]",
                )}
              >
                <Moon className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
                {sleepRemainingSeconds !== null ? (
                  <span>{formatSleepCountdown(sleepRemainingSeconds)}</span>
                ) : sleepTimerMode === "chapter" ? (
                  <span className="hidden sm:inline">Chapter</span>
                ) : null}
              </Button>
            </PopoverTrigger>
            <PopoverContent
              side="top"
              align="center"
              sideOffset={10}
              style={themeVars}
              className="flex w-52 flex-col gap-1 rounded-[14px] border-[var(--reader-border)] bg-[var(--reader-canvas)] p-2 text-[var(--reader-ink)]"
            >
              <span className="px-2 py-1 text-[0.6875rem] font-semibold uppercase tracking-[0.06em] text-[var(--reader-muted)]">
                Sleep timer
              </span>
              {(["off", ...TTS_SLEEP_TIMER_PRESETS, "chapter"] as const).map((option) => {
                const active = sleepTimerMode === option;
                const label =
                  option === "off"
                    ? "Off"
                    : option === "chapter"
                      ? "End of chapter"
                      : `${option} minutes`;
                return (
                  <button
                    key={String(option)}
                    type="button"
                    onClick={() => onChangeSleepTimer(option)}
                    className={cn(
                      "flex cursor-pointer items-center justify-between rounded-[9px] border-0 px-2.5 py-1.5 text-left text-[0.8125rem] transition-colors pointer-coarse:min-h-9",
                      active
                        ? "bg-[var(--reader-accent-soft)] font-medium text-[var(--reader-accent)]"
                        : "bg-transparent text-[var(--reader-ink)] hover:bg-[var(--reader-surface)]",
                    )}
                  >
                    <span>{label}</span>
                    {active && typeof option === "number" && sleepRemainingSeconds !== null && (
                      <span className="text-[0.6875rem] tabular-nums">
                        {formatSleepCountdown(sleepRemainingSeconds)}
                      </span>
                    )}
                  </button>
                );
              })}
            </PopoverContent>
          </Popover>

          {/* Voice / Provider / Highlight settings popover */}
          <Popover>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Voice and read aloud settings"
                className="size-7 rounded-full text-[var(--reader-muted)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] pointer-coarse:size-9"
              >
                <Settings2 className="size-3.5" strokeWidth={1.8} />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              side="top"
              align="end"
              sideOffset={10}
              style={themeVars}
              className="flex w-72 flex-col gap-3.5 rounded-[14px] border-[var(--reader-border)] bg-[var(--reader-canvas)] p-3.5 text-[var(--reader-ink)]"
            >
              {providers.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="tts-provider-select"
                    className="text-[0.6875rem] font-semibold uppercase tracking-[0.06em] text-[var(--reader-muted)]"
                  >
                    Voice source
                  </label>
                  <Select
                    value={activeProvider?.id ?? prefs.providerId}
                    onValueChange={onChangeProviderId}
                    disabled={providers.length <= 1}
                  >
                    <SelectTrigger
                      id="tts-provider-select"
                      className="h-8 rounded-[9px] border-[var(--reader-border)] bg-[var(--reader-surface)] text-[0.8125rem] text-[var(--reader-ink)]"
                    >
                      <SelectValue placeholder="Default" />
                    </SelectTrigger>
                    <SelectContent
                      style={themeVars}
                      className="border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[var(--reader-ink)]"
                    >
                      {providers.map((provider) => (
                        <SelectItem key={provider.id} value={provider.id}>
                          {provider.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="tts-voice-select"
                  className="text-[0.6875rem] font-semibold uppercase tracking-[0.06em] text-[var(--reader-muted)]"
                >
                  Voice
                </label>
                {voices.length > 0 ? (
                  <Select
                    value={activeVoice?.id ?? ""}
                    onValueChange={(value) => onChangeVoiceId(value || undefined)}
                  >
                    <SelectTrigger
                      id="tts-voice-select"
                      className="h-8 rounded-[9px] border-[var(--reader-border)] bg-[var(--reader-surface)] text-[0.8125rem] text-[var(--reader-ink)]"
                    >
                      <SelectValue placeholder="System default" />
                    </SelectTrigger>
                    <SelectContent
                      style={themeVars}
                      className="max-h-64 border-[var(--reader-border)] bg-[var(--reader-canvas)] text-[var(--reader-ink)]"
                    >
                      {localVoices.length > 0 && (
                        <SelectGroup>
                          <SelectLabel>On this device (works offline)</SelectLabel>
                          {localVoices.map((voice) => (
                            <SelectItem key={voice.id} value={voice.id}>
                              {voice.name} ({voice.lang})
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      )}
                      {remoteVoices.length > 0 && (
                        <SelectGroup>
                          <SelectLabel>Online</SelectLabel>
                          {remoteVoices.map((voice) => (
                            <SelectItem key={voice.id} value={voice.id}>
                              {voice.name} ({voice.lang})
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      )}
                    </SelectContent>
                  </Select>
                ) : (
                  <span className="text-[0.75rem] text-[var(--reader-muted)]">
                    No voices are available in this browser yet.
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="text-[0.6875rem] font-semibold uppercase tracking-[0.06em] text-[var(--reader-muted)]">
                  Highlighting
                </span>
                <ToggleGroup
                  type="single"
                  value={prefs.highlightMode}
                  onValueChange={(val) => {
                    if (val === "word" || val === "sentence" || val === "off") {
                      onChangeHighlightMode(val);
                    }
                  }}
                  className="flex w-full gap-1 rounded-[10px] bg-[var(--reader-surface)] p-0.5"
                >
                  {(
                    [
                      { id: "word", label: "Word" },
                      { id: "sentence", label: "Sentence" },
                      { id: "off", label: "Off" },
                    ] as const
                  ).map((mode) => (
                    <ToggleGroupItem
                      key={mode.id}
                      value={mode.id}
                      className="h-7 flex-1 rounded-[8px] text-[0.75rem] text-[var(--reader-muted)] data-[state=on]:bg-[var(--reader-accent-soft)] data-[state=on]:text-[var(--reader-accent)]"
                    >
                      {mode.label}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>

              <Separator className="bg-[var(--reader-border)]" />

              <div className="flex items-center justify-between gap-2">
                <label htmlFor="tts-auto-advance" className="cursor-pointer text-[0.8125rem]">
                  Auto-turn pages
                </label>
                <Switch
                  id="tts-auto-advance"
                  checked={prefs.autoAdvancePages}
                  onCheckedChange={onChangeAutoAdvance}
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <label htmlFor="tts-keep-awake" className="cursor-pointer text-[0.8125rem]">
                  Keep screen awake
                </label>
                <Switch
                  id="tts-keep-awake"
                  checked={prefs.keepScreenAwake}
                  onCheckedChange={onChangeKeepScreenAwake}
                />
              </div>
            </PopoverContent>
          </Popover>

          <Separator orientation="vertical" className="mx-0.5 h-4 bg-[var(--reader-border)]" />

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Stop read aloud"
                onClick={onStop}
                className="size-7 rounded-full text-[var(--reader-muted)] hover:bg-[var(--reader-surface)] hover:text-[var(--reader-ink)] pointer-coarse:size-9"
              >
                <X className="size-3.5" strokeWidth={1.85} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">Stop</TooltipContent>
          </Tooltip>
        </div>
      </motion.div>
    </TooltipProvider>
  );
}
