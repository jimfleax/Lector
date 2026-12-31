import type { ReaderPresentationSettings } from "@lector/reader-core";
import { useEffect, useRef, useState } from "react";
import {
  BUNDLED_DEFAULT_FONT,
  type SelectedFontMeta,
  buildFontBinaryKey,
  getCachedFontBlob,
} from "../font-catalog-service.js";
import {
  fetchBundledFontBufferCached,
  findBundledFontFaceRulesCached,
} from "../reader-ui-constants.js";
import type { ReaderStatus } from "../useReaderController.js";

export interface UseReaderFontRegistrationOptions {
  readonly bookId: string;
  readonly controllerStatus: ReaderStatus;
  readonly selectedFont: SelectedFontMeta;
  readonly applyPresentation: (settings: ReaderPresentationSettings) => Promise<void>;
  readonly registerFontFace?:
    | ((
        family: string,
        data: Blob | ArrayBuffer,
        descriptors?: FontFaceDescriptors,
      ) => Promise<void>)
    | undefined;
}

/**
 * Registers bundled and cached reader fonts into the active reader engine
 * using module-level cached font buffers so book switching avoids re-fetching (RD-13, RD-41).
 */
export function useReaderFontRegistration({
  bookId,
  controllerStatus,
  selectedFont,
  applyPresentation,
  registerFontFace,
}: UseReaderFontRegistrationOptions): { readonly fontReadyBookId: string | null } {
  const lastSyncedFontKeyRef = useRef<string | null>(null);
  const [fontReadyBookId, setFontReadyBookId] = useState<string | null>(null);

  useEffect(() => {
    if (controllerStatus !== "ready") {
      return;
    }
    const fontSyncKey = `${bookId}:${selectedFont.id}`;
    const isInitialBookLoad = fontReadyBookId !== bookId;
    if (lastSyncedFontKeyRef.current === fontSyncKey && !isInitialBookLoad) {
      return;
    }
    lastSyncedFontKeyRef.current = fontSyncKey;

    let cancelled = false;
    let settled = false;
    const markReadyAfterPaint = () => {
      if (cancelled || settled || !isInitialBookLoad) {
        return;
      }
      settled = true;
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => {
          if (!cancelled) {
            setFontReadyBookId(bookId);
          }
        });
      } else {
        setFontReadyBookId(bookId);
      }
    };

    // Safety cap so an offline or failing font fetch never traps the reader on the loader.
    const fallbackTimer = isInitialBookLoad ? setTimeout(markReadyAfterPaint, 2_500) : null;

    const loadAndApply = async () => {
      try {
        await applyPresentation({ fontFamily: selectedFont.family });
      } catch {
        // Ignore presentation errors on closed/switching books.
      }

      if (registerFontFace) {
        const registerTasks: Promise<unknown>[] = [];
        if (selectedFont.id === BUNDLED_DEFAULT_FONT.id) {
          const faceRules = findBundledFontFaceRulesCached(selectedFont.family);
          for (const rule of faceRules) {
            registerTasks.push(
              fetchBundledFontBufferCached(rule.url)
                .then(async (buffer) => {
                  if (!buffer || cancelled) {
                    return;
                  }
                  await registerFontFace(selectedFont.family, buffer, {
                    weight: rule.weight,
                    style: rule.style,
                    ...(rule.unicodeRange ? { unicodeRange: rule.unicodeRange } : {}),
                  });
                })
                .catch(() => {
                  // Ignore font registration errors in engines without iframe support.
                }),
            );
          }
        } else {
          const subset = selectedFont.subset ?? "latin";
          const weight = selectedFont.weight ?? 400;
          const style = selectedFont.style === "italic" ? "italic" : "normal";
          const key = buildFontBinaryKey(selectedFont.id, weight, style, subset);

          registerTasks.push(
            getCachedFontBlob(key)
              .then(async (blob) => {
                if (!blob || cancelled) {
                  return;
                }
                const buffer = await blob.arrayBuffer();
                await registerFontFace(selectedFont.family, buffer, {
                  weight: String(weight),
                  style,
                });
              })
              .catch(() => {
                // Ignore font registration errors in engines without iframe support.
              }),
          );
        }
        await Promise.allSettled(registerTasks);
      }

      markReadyAfterPaint();
    };

    void loadAndApply();

    return () => {
      cancelled = true;
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
      }
    };
  }, [
    applyPresentation,
    bookId,
    controllerStatus,
    fontReadyBookId,
    registerFontFace,
    selectedFont,
  ]);

  return { fontReadyBookId };
}
