import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createWebSpeechTtsProvider,
  type SpeechSynthesisLike,
} from "./providers/web-speech-provider.js";

class MockUtterance {
  text: string;
  voice: SpeechSynthesisVoice | null = null;
  lang = "";
  rate = 1;
  pitch = 1;
  onstart: (() => void) | null = null;
  onboundary: ((event: SpeechSynthesisEvent) => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: SpeechSynthesisErrorEvent) => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

describe("createWebSpeechTtsProvider", () => {
  const origUtterance = (globalThis as { SpeechSynthesisUtterance?: unknown })
    .SpeechSynthesisUtterance;

  afterEach(() => {
    (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = origUtterance;
  });

  it("discovers voices asynchronously via voiceschanged and forwards word boundaries", async () => {
    (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = MockUtterance;

    const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
    let voices: SpeechSynthesisVoice[] = [];
    let lastUtterance: MockUtterance | null = null;

    const synth: SpeechSynthesisLike = {
      speaking: false,
      pending: false,
      paused: false,
      getVoices: () => voices,
      speak: (utt) => {
        lastUtterance = utt as unknown as MockUtterance;
        lastUtterance.onstart?.();
        lastUtterance.onboundary?.({
          name: "sentence",
          charIndex: 0,
        } as unknown as SpeechSynthesisEvent);
        lastUtterance.onboundary?.({
          name: "word",
          charIndex: 6,
          charLength: 5,
        } as unknown as SpeechSynthesisEvent);
        lastUtterance.onend?.();
      },
      cancel: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      addEventListener: (type, cb) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)?.add(cb);
      },
      removeEventListener: (type, cb) => {
        listeners.get(type)?.delete(cb);
      },
    };

    const provider = createWebSpeechTtsProvider({
      getSynth: () => synth,
      createUtterance: (text) => new MockUtterance(text) as unknown as SpeechSynthesisUtterance,
      voiceTimeoutMs: 500,
    });

    const voicesPromise = provider.listVoices();
    voices = [
      {
        voiceURI: "samantha",
        name: "Samantha",
        lang: "en-US",
        localService: true,
        default: true,
      },
    ];
    for (const cb of listeners.get("voiceschanged") ?? []) {
      if (typeof cb === "function") cb(new Event("voiceschanged"));
    }

    const discovered = await voicesPromise;
    expect(discovered).toHaveLength(1);
    expect(discovered[0]?.id).toBe("samantha");

    const onWordBoundary = vi.fn();
    const onError = vi.fn();
    await provider.speak({
      text: "Hello world",
      voiceId: "samantha",
      rate: 1.5,
      onWordBoundary,
      onError,
    });

    expect(onWordBoundary).toHaveBeenCalledTimes(1);
    expect(onWordBoundary).toHaveBeenCalledWith({ charIndex: 6, charLength: 5 });
    expect(onError).not.toHaveBeenCalled();
    expect(lastUtterance).not.toBeNull();
    expect(lastUtterance!.rate).toBe(1.5);
  });

  it("ignores canceled/interrupted error events without surfacing failure", async () => {
    (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = MockUtterance;
    const synth: SpeechSynthesisLike = {
      speaking: false,
      pending: false,
      paused: false,
      getVoices: () => [],
      speak: (utt) => {
        const mock = utt as unknown as MockUtterance;
        mock.onerror?.({ error: "canceled" } as unknown as SpeechSynthesisErrorEvent);
      },
      cancel: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
    };

    const provider = createWebSpeechTtsProvider({
      getSynth: () => synth,
      createUtterance: (text) => new MockUtterance(text) as unknown as SpeechSynthesisUtterance,
    });
    const onError = vi.fn();
    await provider.speak({ text: "Stop me", onError });
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports actionable NO_VOICES error when synthesis fails with zero available voices", async () => {
    (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = MockUtterance;
    let capturedLang = "";
    const synth: SpeechSynthesisLike = {
      speaking: false,
      pending: false,
      paused: false,
      getVoices: () => [],
      speak: (utt) => {
        const mock = utt as unknown as MockUtterance;
        capturedLang = mock.lang;
        mock.onerror?.({ error: "synthesis-failed" } as unknown as SpeechSynthesisErrorEvent);
      },
      cancel: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
    };

    const provider = createWebSpeechTtsProvider({
      getSynth: () => synth,
      createUtterance: (text) => new MockUtterance(text) as unknown as SpeechSynthesisUtterance,
    });
    const onError = vi.fn();
    await provider.speak({ text: "Hello", onError });
    expect(capturedLang.length).toBeGreaterThan(0);
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        code: "NO_VOICES",
        recoverable: true,
      }),
    );
  });
});
