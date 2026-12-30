import type { ReaderPresentationSettings, ReadingSpeedSnapshot } from "@lector/reader-core";
import { useEffect, useRef, useState } from "react";
import type { LibraryApiClient } from "../../library/api.js";
import {
  fromBookTheme,
  fromContractReadingSpeed,
  pickNewerReadingSpeedSnapshot,
  syncBookPreferencesToServer,
  syncReadingSpeedToServer,
  toPresentationPatch,
  toUpdateBookPreferencesPayload,
} from "../book-preferences-sync.js";
import { canonicalJson } from "../reader-ui-constants.js";
import type { ReaderThemeId } from "../reader-themes.js";
import { readBookReadingSpeed } from "../reading-speed-store.js";

export interface UseReaderBookPrefsSyncOptions {
  readonly bookId: string;
  readonly accountId: string | null;
  readonly api: Partial<Pick<LibraryApiClient, "getBookPreferences" | "updateBookPreferences">>;
  readonly enabled: boolean;
  readonly presentation: ReaderPresentationSettings;
  readonly theme: ReaderThemeId;
  readonly prefersDark: boolean;
  readonly setTheme: (theme: ReaderThemeId) => void;
  readonly applyPresentation: (settings: ReaderPresentationSettings) => Promise<void>;
  readonly applyReadingSpeedSnapshot?: ((snapshot: ReadingSpeedSnapshot) => void) | undefined;
  readonly lastSyncedThemeRef: React.MutableRefObject<ReaderThemeId | null>;
}

export interface UseReaderBookPrefsSyncResult {
  readonly prefsSyncFailed: boolean;
}

/**
 * Hydrates and persists per-book display preferences across devices with
 * key-order-independent payload diffing and tracked sync failure status (RD-10).
 */
export function useReaderBookPrefsSync({
  bookId,
  accountId,
  api,
  enabled,
  presentation,
  theme,
  prefersDark,
  setTheme,
  applyPresentation,
  applyReadingSpeedSnapshot,
  lastSyncedThemeRef,
}: UseReaderBookPrefsSyncOptions): UseReaderBookPrefsSyncResult {
  const [prefsSyncFailed, setPrefsSyncFailed] = useState(false);
  const bookPrefsHydratedForRef = useRef<string | null>(null);
  const lastSavedBookPrefsPayloadRef = useRef<string | null>(null);
  const isHydratingBookPrefsRef = useRef(false);

  const depsRef = useRef({
    presentation,
    theme,
    prefersDark,
    setTheme,
    applyPresentation,
    applyReadingSpeedSnapshot,
    api,
  });
  depsRef.current = {
    presentation,
    theme,
    prefersDark,
    setTheme,
    applyPresentation,
    applyReadingSpeedSnapshot,
    api,
  };

  useEffect(() => {
    const getBookPreferences = depsRef.current.api.getBookPreferences;
    if (!enabled || typeof getBookPreferences !== "function") {
      return;
    }
    let cancelled = false;
    bookPrefsHydratedForRef.current = null;
    isHydratingBookPrefsRef.current = true;
    setPrefsSyncFailed(false);

    void getBookPreferences
      .call(depsRef.current.api, bookId)
      .then((remote) => {
        if (cancelled) {
          return;
        }
        const current = depsRef.current;
        const patch = toPresentationPatch(remote, current.prefersDark);
        const mappedTheme = fromBookTheme(remote.theme, current.prefersDark);
        if (Object.keys(patch).length > 0) {
          void current.applyPresentation(patch);
        }
        if (mappedTheme !== undefined && mappedTheme !== current.theme) {
          lastSyncedThemeRef.current = mappedTheme;
          current.setTheme(mappedTheme);
        }
        lastSavedBookPrefsPayloadRef.current = canonicalJson(
          toUpdateBookPreferencesPayload(
            { ...current.presentation, ...patch },
            mappedTheme ?? current.theme,
            remote.fontFamily,
          ),
        );
        const localSpeed = readBookReadingSpeed(bookId, accountId);
        const remoteSpeed = fromContractReadingSpeed(remote.readingSpeed);
        const merged = pickNewerReadingSpeedSnapshot(localSpeed, remoteSpeed);
        if (merged.winner === "remote" && merged.snapshot) {
          current.applyReadingSpeedSnapshot?.(merged.snapshot);
        } else if (
          merged.winner === "local" &&
          merged.snapshot &&
          !remoteSpeed &&
          typeof current.api.updateBookPreferences === "function"
        ) {
          void syncReadingSpeedToServer(
            { updateBookPreferences: current.api.updateBookPreferences.bind(current.api) },
            bookId,
            merged.snapshot,
          );
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPrefsSyncFailed(true);
        }
      })
      .finally(() => {
        if (!cancelled) {
          bookPrefsHydratedForRef.current = bookId;
          isHydratingBookPrefsRef.current = false;
        }
      });

    return () => {
      cancelled = true;
    };
  }, [accountId, bookId, enabled, lastSyncedThemeRef]);

  useEffect(() => {
    const updateBookPreferences = api.updateBookPreferences;
    if (
      !enabled ||
      typeof updateBookPreferences !== "function" ||
      bookPrefsHydratedForRef.current !== bookId ||
      isHydratingBookPrefsRef.current
    ) {
      return;
    }
    const payload = toUpdateBookPreferencesPayload(presentation, theme);
    const serialized = canonicalJson(payload);
    if (serialized === lastSavedBookPrefsPayloadRef.current) {
      return;
    }
    const timer = setTimeout(() => {
      void syncBookPreferencesToServer(
        { updateBookPreferences: updateBookPreferences.bind(api) },
        bookId,
        payload,
      ).then((ok) => {
        if (ok) {
          lastSavedBookPrefsPayloadRef.current = serialized;
          setPrefsSyncFailed(false);
        } else {
          setPrefsSyncFailed(true);
        }
      });
    }, 500);
    return () => {
      clearTimeout(timer);
    };
  }, [api, bookId, enabled, presentation, theme]);

  return { prefsSyncFailed };
}
