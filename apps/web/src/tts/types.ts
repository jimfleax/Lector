/**
 * Pure, provider-agnostic contracts for Offline/Pluggable Text-to-Speech (TTS).
 * Zero DOM, React, Electron, or backend dependencies so any provider adapter
 * (Web Speech API, Electron native OS IPC, Piper WASM, Kokoro ONNX, cloud neural TTS)
 * can implement `TtsProvider` without modifying reader UI or hooks.
 */

export type TtsProviderId = string;

export type TtsHighlightMode = "word" | "sentence" | "off";

export type TtsSleepTimerMode = "off" | 5 | 15 | 30 | 45 | 60 | "chapter";

export type TtsChannel = "idle" | "book" | "snippet";

export type TtsPlaybackStatus = "idle" | "loading" | "speaking" | "paused" | "error";

export interface TtsVoice {
  readonly id: string;
  readonly name: string;
  readonly lang: string;
  readonly localService: boolean;
  readonly providerId: TtsProviderId;
}

export interface TtsCapabilities {
  readonly offline: boolean;
  readonly wordBoundaries: boolean;
  readonly pauseResume: boolean;
  readonly adjustableRate: boolean;
  readonly adjustablePitch: boolean;
  readonly selectableVoice: boolean;
}

export interface TtsWordBoundaryEvent {
  readonly charIndex: number;
  readonly charLength?: number | undefined;
}

export type TtsErrorCode =
  | "UNSUPPORTED"
  | "NO_VOICES"
  | "SYNTHESIS_FAILED"
  | "CANCELLED"
  | "PROVIDER_ERROR";

export interface TtsError {
  readonly code: TtsErrorCode;
  readonly message: string;
  readonly recoverable: boolean;
}

export interface TtsSpeakOptions {
  readonly text: string;
  readonly voiceId?: string | undefined;
  readonly lang?: string | undefined;
  readonly rate?: number | undefined;
  readonly pitch?: number | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly onStart?: (() => void) | undefined;
  readonly onWordBoundary?: ((event: TtsWordBoundaryEvent) => void) | undefined;
  readonly onEnd?: (() => void) | undefined;
  readonly onError?: ((error: TtsError) => void) | undefined;
}

export interface TtsProvider {
  readonly id: TtsProviderId;
  readonly label: string;
  readonly capabilities: TtsCapabilities;
  isSupported(): boolean;
  listVoices(): Promise<readonly TtsVoice[]>;
  speak(options: TtsSpeakOptions): Promise<void>;
  pause(): void;
  resume(): void;
  stop(): void;
  subscribeVoicesChanged?(listener: () => void): () => void;
}

export interface TtsPlaybackPrefs {
  readonly providerId: TtsProviderId;
  readonly voiceId?: string | undefined;
  readonly rate: number;
  readonly pitch: number;
  readonly highlightMode: TtsHighlightMode;
  readonly autoAdvancePages: boolean;
  readonly keepScreenAwake: boolean;
}

export interface TextSentenceSegment {
  readonly index: number;
  readonly text: string;
  readonly start: number;
  readonly end: number;
}
