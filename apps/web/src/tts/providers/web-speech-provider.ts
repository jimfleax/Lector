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

/**
 * Web Speech API (`window.speechSynthesis`) adapter implementing `TtsProvider`.
 * Handles async `voiceschanged` discovery, generation-guarded cancel-before-speak,
 * AbortSignal cancellation, and non-fatal canceled/interrupted events.
 */
export function createWebSpeechTtsProvider(
  options: CreateWebSpeechProviderOptions = {},
): TtsProvider {
  const getSynth = options.getSynth ?? defaultGetSynth;
  const createUtterance = options.createUtterance ?? defaultCreateUtterance;
  const voiceTimeoutMs = options.voiceTimeoutMs ?? 1500;

  let activeGeneration = 0;
  let activeAbortCleanup: (() => void) | null = null;
  let cachedNativeVoices: SpeechSynthesisVoice[] = [];

  function clearAbortCleanup() {
    if (activeAbortCleanup) {
      activeAbortCleanup();
      activeAbortCleanup = null;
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
    clearAbortCleanup();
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

    // Cancel previous utterance cleanly and bind a new generation guard.
    stop();
    const generation = activeGeneration;

    return new Promise<void>((resolve) => {
      let settled = false;

      const finish = () => {
        if (settled) {
          return;
        }
        settled = true;
        if (generation === activeGeneration) {
          clearAbortCleanup();
        }
        resolve();
      };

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
      if (!utterance.lang && speakOptions.lang) {
        utterance.lang = speakOptions.lang;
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
        speakOptions.onStart?.();
      };

      utterance.onboundary = (event: SpeechSynthesisEvent) => {
        if (generation !== activeGeneration) {
          return;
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
        const error: TtsError = {
          code: "SYNTHESIS_FAILED",
          message: event.error
            ? "Read aloud ran into a problem. Please try again."
            : "Read aloud couldn't play this passage. Please try again.",
          recoverable: true,
        };
        speakOptions.onError?.(error);
        finish();
      };

      if (speakOptions.signal) {
        const onAbort = () => {
          if (generation === activeGeneration) {
            stop();
          }
          finish();
        };
        speakOptions.signal.addEventListener("abort", onAbort, { once: true });
        activeAbortCleanup = () => {
          speakOptions.signal?.removeEventListener("abort", onAbort);
        };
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
