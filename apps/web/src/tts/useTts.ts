import type { ReadableReaderContent } from "@lector/reader-core";
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildDomRangeFromOffsets,
  buildExtractedSurfaceFromContent,
  extractActiveReaderSurface,
  type ExtractedReaderSurface,
} from "./dom-text-extractor.js";
import { defaultTtsRegistry, type TtsProviderRegistry } from "./provider-registry.js";
import { pickPreferredVoice, resolveWordRangeAtOffset } from "./sentence-segmenter.js";
import { clampTtsPitch, clampTtsRate } from "./tts-prefs.js";
import type {
  TtsChannel,
  TtsError,
  TtsHighlightMode,
  TtsPlaybackPrefs,
  TtsPlaybackStatus,
  TtsProvider,
  TtsProviderId,
  TtsSleepTimerMode,
  TtsVoice,
} from "./types.js";
import { useTtsPreferences } from "./useTtsPreferences.js";
import { useTtsSleepTimer } from "./useTtsSleepTimer.js";
import { applyTtsHighlight, clearTtsHighlights } from "./word-highlighter.js";

export interface UseTtsOptions {
  readonly registry?: TtsProviderRegistry | undefined;
  readonly surfaceRef: RefObject<HTMLElement | null>;
  readonly isReady: boolean;
  readonly bookId: string;
  readonly chapterKey?: string | undefined;
  readonly progress: number;
  readonly accentHex: string;
  readonly isDark: boolean;
  readonly bookLang?: string | undefined;
  readonly getReadableContent?: (() => Promise<ReadableReaderContent | null>) | undefined;
  readonly revealReadableRange?: ((range: unknown) => Promise<void>) | undefined;
  readonly onAdvancePage?: (() => Promise<void> | void) | undefined;
}

export interface UseTtsResult {
  readonly supported: boolean;
  readonly channel: TtsChannel;
  readonly status: TtsPlaybackStatus;
  readonly error: TtsError | null;
  readonly providers: readonly TtsProvider[];
  readonly activeProvider: TtsProvider | null;
  readonly voices: readonly TtsVoice[];
  readonly activeVoice: TtsVoice | null;
  readonly prefs: TtsPlaybackPrefs;
  readonly currentSentenceIndex: number;
  readonly totalSentences: number;
  readonly currentSentenceText: string;
  readonly speakingSnippetText: string | null;
  readonly sleepTimerMode: TtsSleepTimerMode;
  readonly sleepRemainingSeconds: number | null;
  startBookReadAloud(): void;
  toggleBookReadAloud(): void;
  pauseBook(): void;
  resumeBook(): void;
  stopAll(): void;
  nextSentence(): void;
  prevSentence(): void;
  speakSnippet(text: string, lang?: string | undefined): void;
  stopSnippet(): void;
  toggleSnippet(text: string, lang?: string | undefined): void;
  setRate(rate: number): void;
  setPitch(pitch: number): void;
  setVoiceId(voiceId: string | undefined): void;
  setProviderId(providerId: TtsProviderId): void;
  setHighlightMode(mode: TtsHighlightMode): void;
  setAutoAdvancePages(enabled: boolean): void;
  setKeepScreenAwake(enabled: boolean): void;
  setSleepTimer(mode: TtsSleepTimerMode): void;
}

function waitFrames(count = 2): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame !== "function") {
      setTimeout(resolve, 60);
      return;
    }
    let remaining = count;
    const tick = () => {
      remaining -= 1;
      if (remaining <= 0) {
        resolve();
      } else {
        requestAnimationFrame(tick);
      }
    };
    requestAnimationFrame(tick);
  });
}

export function useTts(options: UseTtsOptions): UseTtsResult {
  const {
    registry = defaultTtsRegistry,
    surfaceRef,
    isReady,
    bookId,
    chapterKey,
    progress,
    accentHex,
    isDark,
    bookLang,
    getReadableContent,
    revealReadableRange,
    onAdvancePage,
  } = options;

  const { prefs, updatePrefs } = useTtsPreferences();
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const [voices, setVoices] = useState<readonly TtsVoice[]>([]);
  const [channel, setChannel] = useState<TtsChannel>("idle");
  const [status, setStatus] = useState<TtsPlaybackStatus>("idle");
  const [error, setError] = useState<TtsError | null>(null);
  const [currentSentenceIndex, setCurrentSentenceIndex] = useState(0);
  const [totalSentences, setTotalSentences] = useState(0);
  const [currentSentenceText, setCurrentSentenceText] = useState("");
  const [speakingSnippetText, setSpeakingSnippetText] = useState<string | null>(null);

  const providers = useMemo(() => registry.listSupported(), [registry]);
  const activeProvider = useMemo(
    () => registry.resolveActive(prefs.providerId),
    [prefs.providerId, registry],
  );
  const activeVoice = useMemo(
    () => pickPreferredVoice(voices, prefs.voiceId, bookLang),
    [bookLang, prefs.voiceId, voices],
  );

  const activeProviderRef = useRef(activeProvider);
  activeProviderRef.current = activeProvider;
  const activeVoiceRef = useRef(activeVoice);
  activeVoiceRef.current = activeVoice;
  const voicesRef = useRef(voices);
  voicesRef.current = voices;
  const accentHexRef = useRef(accentHex);
  accentHexRef.current = accentHex;
  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;
  const progressRef = useRef(progress);
  progressRef.current = progress;
  const onAdvancePageRef = useRef(onAdvancePage);
  onAdvancePageRef.current = onAdvancePage;
  const getReadableContentRef = useRef(getReadableContent);
  getReadableContentRef.current = getReadableContent;
  const revealReadableRangeRef = useRef(revealReadableRange);
  revealReadableRangeRef.current = revealReadableRange;

  const resolveSurface = useCallback(async (): Promise<ExtractedReaderSurface | null> => {
    if (getReadableContentRef.current) {
      try {
        const content = await getReadableContentRef.current();
        const extracted = buildExtractedSurfaceFromContent(content);
        if (extracted) {
          return extracted;
        }
      } catch {
        // Fall through to DOM fallback.
      }
    }
    return extractActiveReaderSurface(surfaceRef.current);
  }, [surfaceRef]);

  const surfaceDataRef = useRef<ExtractedReaderSurface | null>(null);
  const activeHighlightDocRef = useRef<Document | null>(null);
  const sessionTokenRef = useRef(0);
  const bookPausedForSnippetRef = useRef(false);
  const bookSentenceIdxRef = useRef(0);
  const prevBookIdRef = useRef(bookId);
  const resetSleepTimerRef = useRef<() => void>(() => {});

  // Load voices from active provider and subscribe to async voice changes.
  useEffect(() => {
    if (!activeProvider) {
      setVoices([]);
      return;
    }
    let cancelled = false;
    const load = () => {
      void activeProvider
        .listVoices()
        .then((list) => {
          if (!cancelled) {
            setVoices(list);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setVoices([]);
          }
        });
    };
    load();
    const unsub = activeProvider.subscribeVoicesChanged?.(load);
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [activeProvider]);

  const clearCurrentHighlight = useCallback(() => {
    clearTtsHighlights(activeHighlightDocRef.current);
    activeHighlightDocRef.current = null;
  }, []);

  const stopAll = useCallback(() => {
    sessionTokenRef.current += 1;
    bookPausedForSnippetRef.current = false;
    bookSentenceIdxRef.current = 0;
    activeProviderRef.current?.stop();
    clearCurrentHighlight();
    surfaceDataRef.current = null;
    setChannel("idle");
    setStatus("idle");
    setError(null);
    setSpeakingSnippetText(null);
    setCurrentSentenceText("");
    setCurrentSentenceIndex(0);
    setTotalSentences(0);
    resetSleepTimerRef.current();
  }, [clearCurrentHighlight]);

  const {
    sleepTimerMode,
    sleepRemainingSeconds,
    initialChapterKeyRef: timerChapterKeyRef,
    setSleepTimer,
    resetSleepTimer,
  } = useTtsSleepTimer({
    channel,
    status,
    chapterKey,
    onExpire: stopAll,
  });
  resetSleepTimerRef.current = resetSleepTimer;

  const speakBookFromIndex = useCallback(
    (startIndex: number, existingSurface?: ExtractedReaderSurface | null) => {
      const provider = activeProviderRef.current;
      if (!provider) {
        setStatus("error");
        setError({
          code: "UNSUPPORTED",
          message: "Read aloud isn't supported in this browser. Try a different browser to listen.",
          recoverable: false,
        });
        return;
      }

      const surface =
        existingSurface ?? surfaceDataRef.current ?? extractActiveReaderSurface(surfaceRef.current);
      if (!surface || surface.sentences.length === 0) {
        setStatus("error");
        setError({
          code: "SYNTHESIS_FAILED",
          message: "No readable text found on this page.",
          recoverable: true,
        });
        return;
      }

      surfaceDataRef.current = surface;
      if (activeHighlightDocRef.current && activeHighlightDocRef.current !== surface.doc) {
        clearTtsHighlights(activeHighlightDocRef.current);
      }
      activeHighlightDocRef.current = surface.doc;

      sessionTokenRef.current += 1;
      const token = sessionTokenRef.current;
      setChannel("book");
      setSpeakingSnippetText(null);
      setError(null);
      setTotalSentences(surface.sentences.length);

      const runQueue = async (idx: number) => {
        let currentIdx = Math.max(0, idx);
        let activeSurface = surface;

        while (token === sessionTokenRef.current) {
          if (currentIdx >= activeSurface.sentences.length) {
            if (
              !prefsRef.current.autoAdvancePages ||
              !onAdvancePageRef.current ||
              progressRef.current >= 0.995
            ) {
              if (token === sessionTokenRef.current) {
                clearCurrentHighlight();
                setChannel("idle");
                setStatus("idle");
              }
              return;
            }

            const prevText = activeSurface.fullText;
            clearCurrentHighlight();
            try {
              await onAdvancePageRef.current();
            } catch {
              if (token === sessionTokenRef.current) {
                setChannel("idle");
                setStatus("idle");
              }
              return;
            }
            await waitFrames(4);
            if (token !== sessionTokenRef.current) {
              return;
            }
            let refreshed: ExtractedReaderSurface | null = null;
            for (let attempt = 0; attempt < 8; attempt += 1) {
              if (token !== sessionTokenRef.current) {
                return;
              }
              const candidate = await resolveSurface();
              if (candidate && candidate.sentences.length > 0 && candidate.fullText !== prevText) {
                refreshed = candidate;
                break;
              }
              await new Promise((r) => setTimeout(r, 180));
            }
            if (!refreshed || refreshed.sentences.length === 0) {
              if (token === sessionTokenRef.current) {
                setChannel("idle");
                setStatus("idle");
              }
              return;
            }
            activeSurface = refreshed;
            surfaceDataRef.current = refreshed;
            activeHighlightDocRef.current = refreshed.doc;
            setTotalSentences(refreshed.sentences.length);
            currentIdx = refreshed.startSentenceIndex;
            continue;
          }

          const segment = activeSurface.sentences[currentIdx];
          if (!segment) {
            currentIdx += 1;
            continue;
          }

          bookSentenceIdxRef.current = currentIdx;
          setCurrentSentenceIndex(currentIdx);
          setCurrentSentenceText(segment.text);
          setStatus("speaking");

          if (activeSurface.doc) {
            if (activeSurface.isPaginated && revealReadableRangeRef.current) {
              const sentenceRange = buildDomRangeFromOffsets(
                activeSurface.doc,
                activeSurface.nodeSpans,
                segment.start,
                segment.end,
              );
              if (sentenceRange) {
                await revealReadableRangeRef.current(sentenceRange);
              }
            }
            if (token !== sessionTokenRef.current) {
              return;
            }
            applyTtsHighlight({
              doc: activeSurface.doc,
              nodeSpans: activeSurface.nodeSpans,
              mode: prefsRef.current.highlightMode,
              sentenceStart: segment.start,
              sentenceEnd: segment.end,
              accentHex: accentHexRef.current,
              isDark: isDarkRef.current,
              autoScroll: !activeSurface.isPaginated,
            });
          }

          let failed = false;
          await provider.speak({
            text: segment.text,
            voiceId: activeVoiceRef.current?.id,
            lang: activeVoiceRef.current?.lang ?? bookLang,
            rate: prefsRef.current.rate,
            pitch: prefsRef.current.pitch,
            onWordBoundary: (evt) => {
              if (
                token !== sessionTokenRef.current ||
                !activeSurface.doc ||
                prefsRef.current.highlightMode !== "word"
              ) {
                return;
              }
              const wordRange = resolveWordRangeAtOffset(
                segment.text,
                evt.charIndex,
                evt.charLength,
              );
              applyTtsHighlight({
                doc: activeSurface.doc,
                nodeSpans: activeSurface.nodeSpans,
                mode: prefsRef.current.highlightMode,
                sentenceStart: segment.start,
                sentenceEnd: segment.end,
                wordStart: wordRange ? segment.start + wordRange.start : undefined,
                wordEnd: wordRange ? segment.start + wordRange.end : undefined,
                accentHex: accentHexRef.current,
                isDark: isDarkRef.current,
                autoScroll: !activeSurface.isPaginated,
              });
            },
            onError: (err) => {
              if (token !== sessionTokenRef.current) {
                return;
              }
              failed = true;
              setError(err);
              setStatus("error");
            },
          });

          if (token !== sessionTokenRef.current || failed) {
            return;
          }
          currentIdx += 1;
        }
      };

      void runQueue(startIndex);
    },
    [bookLang, clearCurrentHighlight, resolveSurface, surfaceRef],
  );

  const startBookReadAloud = useCallback(() => {
    if (!isReady) {
      return;
    }
    void resolveSurface().then((surface) => {
      if (!surface) {
        setError({
          code: "SYNTHESIS_FAILED",
          message: "No readable text found on this page.",
          recoverable: true,
        });
        setStatus("error");
        setChannel("book");
        return;
      }
      timerChapterKeyRef.current = chapterKey;
      speakBookFromIndex(surface.startSentenceIndex, surface);
    });
  }, [chapterKey, isReady, resolveSurface, speakBookFromIndex, timerChapterKeyRef]);

  const pauseBook = useCallback(() => {
    if (channel !== "book" || status !== "speaking") {
      return;
    }
    activeProviderRef.current?.pause();
    setStatus("paused");
  }, [channel, status]);

  const resumeBook = useCallback(() => {
    if (channel !== "book" || status !== "paused") {
      return;
    }
    activeProviderRef.current?.resume();
    setStatus("speaking");
  }, [channel, status]);

  const toggleBookReadAloud = useCallback(() => {
    if (channel === "book") {
      if (status === "speaking") {
        pauseBook();
      } else if (status === "paused") {
        resumeBook();
      } else {
        startBookReadAloud();
      }
      return;
    }
    startBookReadAloud();
  }, [channel, pauseBook, resumeBook, startBookReadAloud, status]);

  const nextSentence = useCallback(() => {
    if (channel !== "book" || !surfaceDataRef.current) {
      return;
    }
    const nextIdx = Math.min(
      surfaceDataRef.current.sentences.length - 1,
      bookSentenceIdxRef.current + 1,
    );
    speakBookFromIndex(nextIdx, surfaceDataRef.current);
  }, [channel, speakBookFromIndex]);

  const prevSentence = useCallback(() => {
    if (channel !== "book" || !surfaceDataRef.current) {
      return;
    }
    const prevIdx = Math.max(0, bookSentenceIdxRef.current - 1);
    speakBookFromIndex(prevIdx, surfaceDataRef.current);
  }, [channel, speakBookFromIndex]);

  const stopSnippet = useCallback(() => {
    if (channel !== "snippet") {
      return;
    }
    sessionTokenRef.current += 1;
    activeProviderRef.current?.stop();
    setSpeakingSnippetText(null);
    if (bookPausedForSnippetRef.current && surfaceDataRef.current) {
      bookPausedForSnippetRef.current = false;
      speakBookFromIndex(bookSentenceIdxRef.current, surfaceDataRef.current);
    } else {
      setChannel("idle");
      setStatus("idle");
    }
  }, [channel, speakBookFromIndex]);

  const speakSnippet = useCallback(
    (text: string, lang?: string | undefined) => {
      const cleaned = text.trim();
      if (cleaned === "") {
        return;
      }
      const provider = activeProviderRef.current;
      if (!provider) {
        setError({
          code: "UNSUPPORTED",
          message: "Read aloud isn't supported in this browser. Try a different browser to listen.",
          recoverable: false,
        });
        setStatus("error");
        return;
      }

      if (channel === "book" && status === "speaking") {
        bookPausedForSnippetRef.current = true;
      }
      sessionTokenRef.current += 1;
      const token = sessionTokenRef.current;
      setChannel("snippet");
      setStatus("speaking");
      setError(null);
      setSpeakingSnippetText(cleaned);

      const chosenVoice = lang
        ? pickPreferredVoice(voicesRef.current, undefined, lang)
        : activeVoiceRef.current;

      void provider.speak({
        text: cleaned,
        voiceId: chosenVoice?.id,
        lang: lang ?? chosenVoice?.lang ?? bookLang,
        rate: prefsRef.current.rate,
        pitch: prefsRef.current.pitch,
        onError: (err) => {
          if (token !== sessionTokenRef.current) {
            return;
          }
          setError(err);
          setStatus("error");
          setSpeakingSnippetText(null);
        },
        onEnd: () => {
          if (token !== sessionTokenRef.current) {
            return;
          }
          setSpeakingSnippetText(null);
          if (bookPausedForSnippetRef.current && surfaceDataRef.current) {
            bookPausedForSnippetRef.current = false;
            speakBookFromIndex(bookSentenceIdxRef.current, surfaceDataRef.current);
          } else {
            setChannel("idle");
            setStatus("idle");
          }
        },
      });
    },
    [bookLang, channel, speakBookFromIndex, status],
  );

  const toggleSnippet = useCallback(
    (text: string, lang?: string | undefined) => {
      const cleaned = text.trim();
      if (channel === "snippet" && status === "speaking" && speakingSnippetText === cleaned) {
        stopSnippet();
      } else {
        speakSnippet(cleaned, lang);
      }
    },
    [channel, speakSnippet, speakingSnippetText, status, stopSnippet],
  );

  // Live preference updates restart cleanly at current sentence if speaking book.
  const setRate = useCallback(
    (nextRate: number) => {
      const rate = clampTtsRate(nextRate);
      updatePrefs({ rate });
      if (channel === "book" && status === "speaking" && surfaceDataRef.current) {
        prefsRef.current = { ...prefsRef.current, rate };
        speakBookFromIndex(bookSentenceIdxRef.current, surfaceDataRef.current);
      }
    },
    [channel, speakBookFromIndex, status, updatePrefs],
  );

  const setPitch = useCallback(
    (nextPitch: number) => {
      updatePrefs({ pitch: clampTtsPitch(nextPitch) });
    },
    [updatePrefs],
  );

  const setVoiceId = useCallback(
    (voiceId: string | undefined) => {
      updatePrefs({ voiceId });
      if (channel === "book" && status === "speaking" && surfaceDataRef.current) {
        const nextVoice = pickPreferredVoice(voicesRef.current, voiceId, bookLang);
        activeVoiceRef.current = nextVoice;
        speakBookFromIndex(bookSentenceIdxRef.current, surfaceDataRef.current);
      }
    },
    [bookLang, channel, speakBookFromIndex, status, updatePrefs],
  );

  const setProviderId = useCallback(
    (providerId: TtsProviderId) => {
      stopAll();
      updatePrefs({ providerId, voiceId: undefined });
    },
    [stopAll, updatePrefs],
  );

  const setHighlightMode = useCallback(
    (highlightMode: TtsHighlightMode) => {
      updatePrefs({ highlightMode });
      if (highlightMode === "off") {
        clearCurrentHighlight();
      }
    },
    [clearCurrentHighlight, updatePrefs],
  );

  const setAutoAdvancePages = useCallback(
    (autoAdvancePages: boolean) => {
      updatePrefs({ autoAdvancePages });
    },
    [updatePrefs],
  );

  const setKeepScreenAwake = useCallback(
    (keepScreenAwake: boolean) => {
      updatePrefs({ keepScreenAwake });
    },
    [updatePrefs],
  );

  // Reset playback state, sleep timer, and cached surface when switching books.
  useEffect(() => {
    if (prevBookIdRef.current !== bookId) {
      prevBookIdRef.current = bookId;
      stopAll();
    }
  }, [bookId, stopAll]);

  // Clean up speech & highlights on unmount.
  useEffect(() => {
    return () => {
      sessionTokenRef.current += 1;
      activeProviderRef.current?.stop();
      clearTtsHighlights(activeHighlightDocRef.current);
      activeHighlightDocRef.current = null;
    };
  }, []);

  return useMemo(
    () => ({
      supported: activeProvider !== null,
      channel,
      status,
      error,
      providers,
      activeProvider,
      voices,
      activeVoice,
      prefs,
      currentSentenceIndex,
      totalSentences,
      currentSentenceText,
      speakingSnippetText,
      sleepTimerMode,
      sleepRemainingSeconds,
      startBookReadAloud,
      toggleBookReadAloud,
      pauseBook,
      resumeBook,
      stopAll,
      nextSentence,
      prevSentence,
      speakSnippet,
      stopSnippet,
      toggleSnippet,
      setRate,
      setPitch,
      setVoiceId,
      setProviderId,
      setHighlightMode,
      setAutoAdvancePages,
      setKeepScreenAwake,
      setSleepTimer,
    }),
    [
      activeProvider,
      activeVoice,
      channel,
      currentSentenceIndex,
      currentSentenceText,
      error,
      nextSentence,
      pauseBook,
      prefs,
      prevSentence,
      providers,
      resumeBook,
      setAutoAdvancePages,
      setHighlightMode,
      setKeepScreenAwake,
      setPitch,
      setProviderId,
      setRate,
      setSleepTimer,
      setVoiceId,
      sleepRemainingSeconds,
      sleepTimerMode,
      speakSnippet,
      speakingSnippetText,
      startBookReadAloud,
      status,
      stopAll,
      stopSnippet,
      toggleBookReadAloud,
      toggleSnippet,
      totalSentences,
      voices,
    ],
  );
}
