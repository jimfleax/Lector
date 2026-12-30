import type { TtsCapabilities, TtsError, TtsProvider, TtsSpeakOptions, TtsVoice } from "../types.js";

export const WEB_SPEECH_PROVIDER_ID = "web-speech";

export interface SpeechSynthesisLike {
  speaking: boolean;
  pending: boolean;
  paused: boolean;
  getVoices(): SpeechSynthesisVoice[];
  speak(utterance: SpeechSynthesisUtterance): void;
  cancel(): void;
  pause(): void;
  resume(): void;
  addEventListener?(type: string, listener: EventListenerOrEventListenerObject): void;
  removeEventListener?(type: string, listener: EventListenerOrEventListenerObject): void;
}

export interface CreateWebSpeechProviderOptions {
  readonly getSynth?: (() => SpeechSynthesisLike | null) | undefined;
  readonly createUtterance?: ((text: string) => SpeechSynthesisUtterance) | undefined;
  readonly voiceTimeoutMs?: number | undefined;
  readonly startTimeoutMs?: number | undefined;
  readonly cancelDelayMs?: number | undefined;
}

const WEB_SPEECH_CAPABILITIES: TtsCapabilities = {
  offline: true,
  wordBoundaries: true,
  pauseResume: true,
  adjustableRate: true,
  adjustablePitch: true,
  selectableVoice: true,
};

function defaultGetSynth(): SpeechSynthesisLike | null {
  if (typeof window === "undefined" || typeof window.speechSynthesis === "undefined") {
    return null;
  }
  return window.speechSynthesis as SpeechSynthesisLike;
}

function defaultCreateUtterance(text: string): SpeechSynthesisUtterance {
  return new SpeechSynthesisUtterance(text);
}

function toTtsVoice(voice: SpeechSynthesisVoice): TtsVoice {
  const id = voice.voiceURI || `${voice.name}::${voice.lang}`;
  return {
    id,
    name: voice.name || id,
    lang: voice.lang || "en-US",
    localService: Boolean(voice.localService),
    providerId: WEB_SPEECH_PROVIDER_ID,
  };
}

function isCancelErrorCode(errorCode: string | undefined): boolean {
  return errorCode === "canceled" || errorCode === "interrupted";
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.max(min, Math.min(max, value));
}

function getDefaultBrowserLang(): string {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.language === "string" && navigator.language.trim() !== "") {
      return navigator.language.trim();
    }
  } catch {
    // Ignore navigator access errors.
  }
  return "en-US";
}

/**
 * Web Speech API (`window.speechSynthesis`) adapter implementing `TtsProvider`.
 * Handles async `voiceschanged` discovery, generation-guarded cancel-before-speak
 * with Chromium race protection, default BCP-47 lang fallback, actionable
 * zero-voice errors, silent-hang watchdog, and AbortSignal cancellation.
 */
export function createWebSpeechTtsProvider(
  options: CreateWebSpeechProviderOptions = {},
): TtsProvider {
  const getSynth = options.getSynth ?? defaultGetSynth;
  const createUtterance = options.createUtterance ?? defaultCreateUtterance;
  const voiceTimeoutMs = options.voiceTimeoutMs ?? 1500;
  const startTimeoutMs = options.startTimeoutMs ?? 4500;
  const cancelDelayMs = options.cancelDelayMs ?? 35;

  let activeGeneration = 0;
  let activeCleanup: (() => void) | null = null;
  let cachedNativeVoices: SpeechSynthesisVoice[] = [];

  function clearActiveCleanup() {
    if (activeCleanup) {
      activeCleanup();
      activeCleanup = null;
    }
  }

  function readNativeVoices(synth: SpeechSynthesisLike): SpeechSynthesisVoice[] {
    try {
      const list = synth.getVoices();
      if (Array.isArray(list)) {
        cachedNativeVoices = list;
        return list;
      }
    } catch {
      // Ignore browser voice access errors.
    }
    return cachedNativeVoices;
  }

  function isSupported(): boolean {
    return getSynth() !== null && typeof SpeechSynthesisUtterance !== "undefined";
  }

  async function listVoices(): Promise<readonly TtsVoice[]> {
    const synth = getSynth();
    if (!synth) {
      return [];
    }
    const immediate = readNativeVoices(synth);
    if (immediate.length > 0) {
      return immediate.map(toTtsVoice);
    }

    if (typeof synth.addEventListener !== "function") {
      return [];
    }

    return new Promise<readonly TtsVoice[]>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const finish = () => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        synth.removeEventListener?.("voiceschanged", onVoicesChanged);
        resolve(readNativeVoices(synth).map(toTtsVoice));
      };

      const onVoicesChanged = () => {
        if (readNativeVoices(synth).length > 0) {
          finish();
        }
      };

      synth.addEventListener?.("voiceschanged", onVoicesChanged);
      timer = setTimeout(finish, voiceTimeoutMs);
    });
  }

  function stop(): void {
    activeGeneration += 1;
    clearActiveCleanup();
    const synth = getSynth();
    if (!synth) {
      return;
    }
    try {
      synth.cancel();
    } catch {
      // Ignore cancel errors on torn-down windows.
    }
  }

  function pause(): void {
    const synth = getSynth();
    if (!synth) {
      return;
    }
    try {
      synth.pause();
    } catch {
      // Ignore unsupported pause calls.
    }
  }

  function resume(): void {
    const synth = getSynth();
    if (!synth) {
      return;
    }
    try {
      synth.resume();
    } catch {
      // Ignore unsupported resume calls.
    }
  }

  function speak(speakOptions: TtsSpeakOptions): Promise<void> {
    const synth = getSynth();
    if (!synth) {
      const error: TtsError = {
        code: "UNSUPPORTED",
        message: "Read aloud isn't supported in this browser. Try a different browser to listen.",
        recoverable: false,
      };
      speakOptions.onError?.(error);
      return Promise.resolve();
    }

    const text = speakOptions.text.trim();
    if (text === "" || speakOptions.signal?.aborted) {
      return Promise.resolve();
    }

    // Cancel any active speech safely before starting the next utterance.
    const needsCancelDelay = cancelDelayMs > 0 && Boolean(synth.speaking || synth.pending);
    activeGeneration += 1;
    clearActiveCleanup();
    if (needsCancelDelay) {
      try {
        synth.cancel();
      } catch {
        // Ignore cancel errors.
      }
    }
    const generation = activeGeneration;

    return new Promise<void>((resolve) => {
      let settled = false;
      let started = false;
      let startTimer: ReturnType<typeof setTimeout> | null = null;
      let dispatchTimer: ReturnType<typeof setTimeout> | null = null;
      let abortListener: (() => void) | null = null;

      const clearTimers = () => {
        if (startTimer !== null) {
          clearTimeout(startTimer);
          startTimer = null;
        }
        if (dispatchTimer !== null) {
          clearTimeout(dispatchTimer);
          dispatchTimer = null;
        }
      };

      const finish = () => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimers();
        if (abortListener && speakOptions.signal) {
          speakOptions.signal.removeEventListener("abort", abortListener);
        }
        if (generation === activeGeneration) {
          activeCleanup = null;
        }
        resolve();
      };

      activeCleanup = () => {
        clearTimers();
        if (abortListener && speakOptions.signal) {
          speakOptions.signal.removeEventListener("abort", abortListener);
        }
        finish();
      };

      if (speakOptions.signal) {
        abortListener = () => {
          if (generation === activeGeneration) {
            stop();
          }
          finish();
        };
        speakOptions.signal.addEventListener("abort", abortListener, { once: true });
      }

      const dispatchUtterance = () => {
        if (settled || generation !== activeGeneration || speakOptions.signal?.aborted) {
          finish();
          return;
        }

        const utterance = createUtterance(speakOptions.text);
        const nativeVoices = readNativeVoices(synth);
        if (speakOptions.voiceId) {
          const match = nativeVoices.find(
            (v) => (v.voiceURI || `${v.name}::${v.lang}`) === speakOptions.voiceId,
          );
          if (match) {
            utterance.voice = match;
            utterance.lang = match.lang;
          }
        }
        if (!utterance.lang) {
          utterance.lang = speakOptions.lang?.trim() || getDefaultBrowserLang();
        }
        if (speakOptions.rate !== undefined) {
          utterance.rate = clamp(speakOptions.rate, 0.5, 2.5);
        }
        if (speakOptions.pitch !== undefined) {
          utterance.pitch = clamp(speakOptions.pitch, 0.5, 1.5);
        }

        utterance.onstart = () => {
          if (generation !== activeGeneration) {
            return;
          }
          started = true;
          if (startTimer !== null) {
            clearTimeout(startTimer);
            startTimer = null;
          }
          speakOptions.onStart?.();
        };

        utterance.onboundary = (event: SpeechSynthesisEvent) => {
          if (generation !== activeGeneration) {
            return;
          }
          started = true;
          if (startTimer !== null) {
            clearTimeout(startTimer);
            startTimer = null;
          }
          if (event.name !== "word") {
            return;
          }
          const rawLength = (event as SpeechSynthesisEvent & { charLength?: number }).charLength;
          speakOptions.onWordBoundary?.({
            charIndex: event.charIndex,
            ...(typeof rawLength === "number" && rawLength > 0 ? { charLength: rawLength } : {}),
          });
        };

        utterance.onend = () => {
          if (generation === activeGeneration) {
            speakOptions.onEnd?.();
          }
          finish();
        };

        utterance.onerror = (event: SpeechSynthesisErrorEvent) => {
          if (generation !== activeGeneration || isCancelErrorCode(event.error)) {
            finish();
            return;
          }
          const noVoices = readNativeVoices(synth).length === 0;
          const error: TtsError =
            noVoices || event.error === "voice-unavailable" || event.error === "synthesis-unavailable"
              ? {
                  code: "NO_VOICES",
                  message:
                    "No reading voices are available in this browser. Install a voice on your device or try a different browser like Chrome or Edge.",
                  recoverable: true,
                }
              : {
                  code: "SYNTHESIS_FAILED",
                  message: event.error
                    ? "Read aloud ran into a problem. Please try again."
                    : "Read aloud couldn't play this passage. Please try again.",
                  recoverable: true,
                };
          speakOptions.onError?.(error);
          finish();
        };

        if (startTimeoutMs > 0) {
          startTimer = setTimeout(() => {
            if (!started && !settled && generation === activeGeneration) {
              const noVoices = readNativeVoices(synth).length === 0;
              speakOptions.onError?.({
                code: noVoices ? "NO_VOICES" : "SYNTHESIS_FAILED",
                message: noVoices
                  ? "No reading voices are available in this browser. Install a voice on your device or try a different browser like Chrome or Edge."
                  : "Read aloud didn't start. Check your sound or voice settings and try again.",
                recoverable: true,
              });
              try {
                synth.cancel();
              } catch {
                // Ignore cancel error.
              }
              finish();
            }
          }, startTimeoutMs);
        }

        try {
          synth.speak(utterance);
        } catch {
          if (generation === activeGeneration) {
            speakOptions.onError?.({
              code: "SYNTHESIS_FAILED",
              message: "Couldn't start read aloud right now. Please try again.",
              recoverable: true,
            });
          }
          finish();
        }
      };

      if (needsCancelDelay) {
        dispatchTimer = setTimeout(dispatchUtterance, cancelDelayMs);
      } else {
        dispatchUtterance();
      }
    });
  }

  function subscribeVoicesChanged(listener: () => void): () => void {
    const synth = getSynth();
    if (!synth || typeof synth.addEventListener !== "function") {
      return () => {};
    }
    const handler = () => listener();
    synth.addEventListener("voiceschanged", handler);
    return () => {
      synth.removeEventListener?.("voiceschanged", handler);
    };
  }

  return {
    id: WEB_SPEECH_PROVIDER_ID,
    label: "Built-in voice (works offline)",
    capabilities: WEB_SPEECH_CAPABILITIES,
    isSupported,
    listVoices,
    speak,
    pause,
    resume,
    stop,
    subscribeVoicesChanged,
  };
}
