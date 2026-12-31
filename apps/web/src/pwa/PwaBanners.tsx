import { RefreshCw } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useEffect, useState } from "react";
import { getDesktopBridge } from "../desktop-bridge.js";
import { InstallPromptCard } from "./InstallPromptCard.js";
import { PwaBannerCard } from "./PwaBannerCard.js";
import { applySwUpdate, registerServiceWorker, shouldRegisterSw } from "./register-sw.js";
import { useInstallPrompt } from "./useInstallPrompt.js";

export function PwaBanners({ isSignedIn = false }: { isSignedIn?: boolean }) {
  const isDesktop = getDesktopBridge() !== null;
  const [updateReg, setUpdateReg] = useState<ServiceWorkerRegistration | null>(null);
  const { isInstallable, isInstalled, isDismissed, promptInstall, dismiss } = useInstallPrompt(
    !isDesktop && isSignedIn,
  );

  useEffect(() => {
    const canRegister = shouldRegisterSw({
      isProd: import.meta.env.PROD,
      isDesktop,
      hasServiceWorker: typeof navigator !== "undefined" && "serviceWorker" in navigator,
    });
    if (!canRegister) {
      return;
    }
    return registerServiceWorker({
      onUpdateAvailable: (registration) => {
        setUpdateReg(registration);
      },
    });
  }, [isDesktop]);

  const showInstallBanner =
    isSignedIn && isInstallable && !isInstalled && !isDismissed && updateReg === null;

  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-50 flex justify-center sm:inset-x-auto sm:right-4 sm:bottom-[calc(1rem+env(safe-area-inset-bottom))] sm:justify-end">
      <AnimatePresence mode="wait">
        {updateReg ? (
          <PwaBannerCard
            key="pwa-update-banner"
            role="alert"
            ariaLive="assertive"
            message="Update available"
            dismissLabel="Later"
            dismissAriaLabel="Dismiss update prompt"
            actionLabel="Refresh"
            actionMenuId="pwa-apply-update"
            actionMenuLabel="Apply update"
            actionMenuIcon={<RefreshCw className="size-4" strokeWidth={1.75} />}
            dismissMenuId="pwa-dismiss-update"
            onDismiss={() => setUpdateReg(null)}
            onAction={() => {
              applySwUpdate(updateReg);
            }}
          />
        ) : showInstallBanner ? (
          <InstallPromptCard
            key="pwa-install-banner"
            onDismiss={dismiss}
            onInstall={() => {
              void promptInstall();
            }}
          />
        ) : null}
      </AnimatePresence>
    </div>
  );
}
