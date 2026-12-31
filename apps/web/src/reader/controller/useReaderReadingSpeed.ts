import {
  type PositionMetrics,
  type ReadingSpeedEstimator,
  type ReadingSpeedSnapshot,
  type ReadingSpeedState,
  createReadingSpeedEstimator,
} from "@lector/reader-core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  clearBookReadingSpeed,
  readBookReadingSpeed,
  readGlobalReadingSpeedWpm,
  writeBookReadingSpeed,
  writeGlobalReadingSpeedWpm,
} from "../reading-speed-store.js";

export interface UseReaderReadingSpeedOptions {
  readonly bookId: string;
  readonly accountId: string | null;
  readonly remoteGlobalReadingSpeedWpm?: number | undefined;
  readonly onReadingSpeedUpdated?:
    | ((snapshot: ReadingSpeedSnapshot, calibratedGlobalWpm?: number) => void)
    | undefined;
  readonly onReadingSpeedReset?: (() => void) | undefined;
}

export interface UseReaderReadingSpeedResult {
  readonly readingSpeed: ReadingSpeedState;
  readonly estimatorRef: React.MutableRefObject<ReadingSpeedEstimator>;
  readonly recordPosition: (metrics: PositionMetrics, timestampMs: number) => void;
  readonly seedInitialPosition: (metrics: PositionMetrics, timestampMs: number) => void;
  readonly resetReadingSpeed: () => void;
  readonly applyReadingSpeedSnapshot: (snapshot: ReadingSpeedSnapshot) => void;
  readonly pauseEstimator: () => void;
  readonly notifyJump: () => void;
  readonly notifyReflow: () => void;
}

function buildEstimatorForBook(
  bookId: string,
  accountId: string | null,
  remoteGlobalWpm: number | undefined,
): ReadingSpeedEstimator {
  const snapshot = readBookReadingSpeed(bookId, accountId);
  const localGlobal = readGlobalReadingSpeedWpm(accountId);
  const globalBaselineWpm = localGlobal ?? remoteGlobalWpm;
  return createReadingSpeedEstimator({
    ...(snapshot ? { snapshot } : {}),
    ...(globalBaselineWpm !== undefined ? { globalBaselineWpm } : {}),
  });
}

export function useReaderReadingSpeed({
  bookId,
  accountId,
  remoteGlobalReadingSpeedWpm,
  onReadingSpeedUpdated,
  onReadingSpeedReset,
}: UseReaderReadingSpeedOptions): UseReaderReadingSpeedResult {
  const onReadingSpeedUpdatedRef = useRef(onReadingSpeedUpdated);
  onReadingSpeedUpdatedRef.current = onReadingSpeedUpdated;
  const onReadingSpeedResetRef = useRef(onReadingSpeedReset);
  onReadingSpeedResetRef.current = onReadingSpeedReset;
  const remoteGlobalWpmRef = useRef(remoteGlobalReadingSpeedWpm);
  remoteGlobalWpmRef.current = remoteGlobalReadingSpeedWpm;

  const estimatorKey = `${accountId ?? ""}:${bookId}`;
  const estimatorKeyRef = useRef(estimatorKey);

  // Initialize lazily inside useState initializer so render body has zero storage side effects.
  const [initialEstimator] = useState<ReadingSpeedEstimator>(() =>
    buildEstimatorForBook(bookId, accountId, remoteGlobalWpmRef.current),
  );
  const estimatorRef = useRef<ReadingSpeedEstimator>(initialEstimator);
  const [readingSpeed, setReadingSpeed] = useState<ReadingSpeedState>(() =>
    initialEstimator.getState(),
  );

  useEffect(() => {
    if (estimatorKeyRef.current === estimatorKey) {
      return;
    }
    const nextEstimator = buildEstimatorForBook(bookId, accountId, remoteGlobalWpmRef.current);
    estimatorRef.current = nextEstimator;
    estimatorKeyRef.current = estimatorKey;
    setReadingSpeed(nextEstimator.getState());
  }, [accountId, bookId, estimatorKey]);

  const recordPosition = useCallback(
    (metrics: PositionMetrics, timestampMs: number) => {
      const estimator = estimatorRef.current;
      const result = estimator.recordPosition({
        timestampMs,
        wordOffset: metrics.wordOffset,
        sectionIndex: metrics.sectionIndex,
      });
      if (!result.accepted) return;
      const nextState = estimator.getState();
      const snapshot = estimator.toSnapshot();
      writeBookReadingSpeed(bookId, snapshot, accountId);
      let calibratedGlobalWpm: number | undefined;
      if (nextState.status === "calibrated") {
        const prevGlobal = readGlobalReadingSpeedWpm(accountId);
        calibratedGlobalWpm =
          prevGlobal !== null
            ? Math.round(prevGlobal * 0.7 + nextState.effectiveWpm * 0.3)
            : nextState.effectiveWpm;
        writeGlobalReadingSpeedWpm(calibratedGlobalWpm, accountId);
      }
      setReadingSpeed(nextState);
      onReadingSpeedUpdatedRef.current?.(snapshot, calibratedGlobalWpm);
    },
    [accountId, bookId],
  );

  const seedInitialPosition = useCallback((metrics: PositionMetrics, timestampMs: number) => {
    estimatorRef.current.pause();
    estimatorRef.current.recordPosition({
      timestampMs,
      wordOffset: metrics.wordOffset,
      sectionIndex: metrics.sectionIndex,
    });
  }, []);

  const resetReadingSpeed = useCallback(() => {
    clearBookReadingSpeed(bookId, accountId);
    estimatorRef.current.reset();
    setReadingSpeed(estimatorRef.current.getState());
    onReadingSpeedResetRef.current?.();
  }, [accountId, bookId]);

  const applyReadingSpeedSnapshot = useCallback(
    (snapshot: ReadingSpeedSnapshot) => {
      writeBookReadingSpeed(bookId, snapshot, accountId);
      const nextEstimator = createReadingSpeedEstimator({
        snapshot,
        ...(snapshot.globalBaselineWpm !== null
          ? { globalBaselineWpm: snapshot.globalBaselineWpm }
          : {}),
      });
      estimatorRef.current = nextEstimator;
      setReadingSpeed(nextEstimator.getState());
    },
    [accountId, bookId],
  );

  const pauseEstimator = useCallback(() => {
    estimatorRef.current.pause();
  }, []);

  const notifyJump = useCallback(() => {
    estimatorRef.current.notifyJump();
  }, []);

  const notifyReflow = useCallback(() => {
    estimatorRef.current.notifyReflow();
  }, []);

  return useMemo(
    () => ({
      readingSpeed,
      estimatorRef,
      recordPosition,
      seedInitialPosition,
      resetReadingSpeed,
      applyReadingSpeedSnapshot,
      pauseEstimator,
      notifyJump,
      notifyReflow,
    }),
    [
      applyReadingSpeedSnapshot,
      notifyJump,
      notifyReflow,
      pauseEstimator,
      readingSpeed,
      recordPosition,
      resetReadingSpeed,
      seedInitialPosition,
    ],
  );
}
