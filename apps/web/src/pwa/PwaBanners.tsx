import { Download, RefreshCw, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../components/ui/button.js";
import { useContextMenu } from "../components/ui/context-menu.js";
import { getDesktopBridge } from "../desktop-bridge.js";
import { applySwUpdate, registerServiceWorker, shouldRegisterSw } from "./register-sw.js";
import { useInstallPrompt } from "./useInstallPrompt.js";

export function PwaBanners() {
  const isDesktop = getDesktopBridge() !== null;
  const [updateReg, setUpdateReg] = useState<ServiceWorkerRegistration | null>(null);
  const { isInstallable, isInstalled, isDismissed, promptInstall, dismiss } = useInstallPrompt(
    !isDesktop,
  );
  const { openContextMenu } = useContextMenu();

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
        <div
          role="alert"
          aria-live="assertive"
          onContextMenu={(event) => {
            openContextMenu(event, {
              label: "Update available",
              items: [
                {
                  kind: "action",
                  id: "pwa-apply-update",
                  label: "Apply update",
                  icon: <RefreshCw className="size-4" strokeWidth={1.75} />,
                  onSelect: () => {
                    applySwUpdate(updateReg);
                  },
                },
                {
                  kind: "action",
                  id: "pwa-dismiss-update",
                  label: "Dismiss",
                  icon: <X className="size-4" strokeWidth={1.75} />,
                  onSelect: () => setUpdateReg(null),
                },
              ],
            });
          }}
          className="pointer-events-auto flex w-full max-w-sm items-center justify-between gap-2.5 rounded-[14px] border border-[var(--border)] bg-[var(--popover)] px-3 py-2.5 text-[var(--foreground)] shadow-lg sm:gap-3 sm:px-4 sm:py-3"
        >
          <span className="min-w-0 text-[0.875rem] font-medium">Update available</span>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="touch-hit"
              onClick={() => setUpdateReg(null)}
            >
              Later
            </Button>
            <Button
              size="sm"
              className="touch-hit"
              onClick={() => {
                applySwUpdate(updateReg);
              }}
            >
              Refresh
            </Button>
          </div>
        </div>
      ) : (
        <div
          role="status"
          aria-live="polite"
          onContextMenu={(event) => {
            openContextMenu(event, {
              label: "Install Lector",
              items: [
                {
                  kind: "action",
                  id: "pwa-install",
                  label: "Install",
                  icon: <Download className="size-4" strokeWidth={1.75} />,
                  onSelect: () => {
                    void promptInstall();
                  },
                },
                {
                  kind: "action",
                  id: "pwa-dismiss-install",
                  label: "Dismiss",
                  icon: <X className="size-4" strokeWidth={1.75} />,
                  onSelect: dismiss,
                },
              ],
            });
          }}
          className="pointer-events-auto flex w-full max-w-sm items-center justify-between gap-2.5 rounded-[14px] border border-[var(--border)] bg-[var(--popover)] px-3 py-2.5 text-[var(--foreground)] shadow-lg sm:gap-3 sm:px-4 sm:py-3"
        >
          <span className="min-w-0 text-[0.875rem] font-medium">Install Lector</span>
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="touch-hit"
              onClick={dismiss}
              aria-label="Dismiss install prompt"
            >
              Later
            </Button>
            <Button
              size="sm"
              className="touch-hit"
              onClick={() => {
                void promptInstall();
              }}
            >
              Install
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
