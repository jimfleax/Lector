import type { DesktopAppInfo, DesktopAuthStorageStatus } from "@lector/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type DesktopSessionStatus,
  type LectorDesktopBridge,
  getDesktopBridge,
} from "../desktop-bridge.js";

/**
 * Encapsulates optional Electron desktop bridge metadata and desktop Google OAuth flow.
 * Returns `bridge: null` in regular browsers with zero extra DOM or side effects.
 */
export function useDesktopBridge(onSessionChanged?: (status: DesktopSessionStatus) => void) {
  const [bridge] = useState<LectorDesktopBridge | null>(() => getDesktopBridge());
  const [appInfo, setAppInfo] = useState<DesktopAppInfo | null>(null);
  const [storageStatus, setStorageStatus] = useState<DesktopAuthStorageStatus | null>(null);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [oauthMessage, setOauthMessage] = useState<string | null>(null);
  const oauthBusyRef = useRef(false);
  const onSessionChangedRef = useRef(onSessionChanged);
  useEffect(() => {
    onSessionChangedRef.current = onSessionChanged;
  }, [onSessionChanged]);

  useEffect(() => {
    if (!bridge) {
      return;
    }
    let cancelled = false;
    void bridge
      .getAppInfo()
      .then((res) => {
        if (!cancelled && res.ok) {
          setAppInfo(res.data);
        }
      })
      .catch(() => {});
    void bridge
      .getAuthStorageStatus()
      .then((res) => {
        if (!cancelled && res.ok) {
          setStorageStatus(res.data);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [bridge]);

  useEffect(() => {
    if (!bridge?.onSessionChanged) {
      return;
    }
    return bridge.onSessionChanged((status) => {
      if (status.signedIn) {
        setOauthMessage(null);
      }
      onSessionChangedRef.current?.(status);
    });
  }, [bridge]);

  const startDesktopSignIn = useCallback(() => {
    if (!bridge || oauthBusyRef.current) {
      return;
    }
    oauthBusyRef.current = true;
    setOauthBusy(true);
    setOauthMessage(null);
    void bridge
      .startOAuth()
      .then((res) => {
        if (!res.ok) {
          setOauthMessage("Couldn't sign in on desktop. Please try again.");
          return;
        }
        if (res.data.status === "completed") {
          setOauthMessage(null);
        } else if (res.data.status === "unconfigured") {
          setOauthMessage("Google sign-in isn't set up in this version of the desktop app.");
        } else if (res.data.status === "failed") {
          setOauthMessage("Couldn't sign in with Google on desktop. Please try again.");
        } else if (res.data.status === "cancelled") {
          setOauthMessage("Desktop Google sign-in was cancelled.");
        }
      })
      .catch(() => {
        setOauthMessage("Couldn't sign in on desktop. Please try again.");
      })
      .finally(() => {
        oauthBusyRef.current = false;
        setOauthBusy(false);
      });
  }, [bridge]);

  return useMemo(
    () => ({
      bridge,
      appInfo,
      storageStatus,
      oauthBusy,
      oauthMessage,
      startDesktopSignIn,
    }),
    [appInfo, bridge, oauthBusy, oauthMessage, startDesktopSignIn, storageStatus],
  );
}
