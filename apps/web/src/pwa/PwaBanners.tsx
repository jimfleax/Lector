import { Download, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { getDesktopBridge } from "../desktop-bridge.js";
import { PwaBannerCard } from "./PwaBannerCard.js";
import { applySwUpdate, registerServiceWorker, shouldRegisterSw } from "./register-sw.js";
import { useInstallPrompt } from "./useInstallPrompt.js";

export function PwaBanners() {
  const isDesktop = getDesktopBridge() !== null;
  const [updateReg, setUpdateReg] = useState<ServiceWorkerRegistration | null>(null);
  const { isInstallable, isInstalled, isDismissed, promptInstall, dismiss } = useInstallPrompt(
    !isDesktop,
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

  const showInstallBanner = isInstallable && !isInstalled && !isDismissed && updateReg === null;

  if (!updateReg && !showInstallBanner) {
    return null;
  }

  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-50 flex justify-center sm:inset-x-auto sm:right-4 sm:bottom-[calc(1rem+env(safe-area-inset-bottom))] sm:justify-end">
      {updateReg ? (
        <PwaBannerCard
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
      ) : (
        <PwaBannerCard
          role="status"
          ariaLive="polite"
          message="Install Lector"
          dismissLabel="Later"
          dismissAriaLabel="Dismiss install prompt"
          actionLabel="Install"
          actionMenuId="pwa-install"
          actionMenuLabel="Install"
          actionMenuIcon={<Download className="size-4" strokeWidth={1.75} />}
          dismissMenuId="pwa-dismiss-install"
          onDismiss={dismiss}
          onAction={() => {
            void promptInstall();
          }}
        />
      )}
    </div>
  );
}
