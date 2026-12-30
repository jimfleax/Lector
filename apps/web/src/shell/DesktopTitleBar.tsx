import type { DesktopAppInfo } from "@lector/contracts";
import { Copy, FolderOpen, Info, Minus, RotateCw, Square, X } from "lucide-react";
import {
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { resolvePublicAssetUrl } from "@/asset-url.js";
import { ContextMenuProvider, useContextMenuActions } from "@/components/ui/context-menu.js";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover.js";
import { type LectorDesktopBridge, getDesktopBridge } from "@/desktop-bridge.js";

const DRAG_STYLE = { WebkitAppRegion: "drag" } as CSSProperties;
const NO_DRAG_STYLE = { WebkitAppRegion: "no-drag" } as CSSProperties;
const LONG_PRESS_MS = 600;

function invokeBridge<T>(
  action: () => Promise<T> | undefined,
  onSuccess?: (value: T) => void,
): void {
  let result: Promise<T> | undefined;
  try {
    result = action();
  } catch (err) {
    console.error("[DesktopTitleBar] IPC invocation failed:", err);
    return;
  }
  if (!result) {
    return;
  }
  void Promise.resolve(result)
    .then((value) => {
      onSuccess?.(value);
    })
    .catch((err) => {
      console.error("[DesktopTitleBar] IPC call failed:", err);
    });
}

export interface DesktopTitleBarProps {
  readonly bridge?: LectorDesktopBridge | null | undefined;
  readonly initialAppInfo?: DesktopAppInfo | null | undefined;
  readonly initialMaximized?: boolean | undefined;
}

function DesktopTitleBarInner({
  bridge,
  initialAppInfo = null,
  initialMaximized = false,
}: {
  readonly bridge: LectorDesktopBridge;
  readonly initialAppInfo: DesktopAppInfo | null;
  readonly initialMaximized: boolean;
}) {
  const { openContextMenu } = useContextMenuActions();
  const [appInfo, setAppInfo] = useState<DesktopAppInfo | null>(initialAppInfo);
  const [isMaximized, setIsMaximized] = useState<boolean>(initialMaximized);
  const [aboutOpen, setAboutOpen] = useState(false);

  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);

  // Sync dataset flag so CSS sticky headers offset cleanly below titlebar.
  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    const root = document.documentElement;
    root.dataset.desktopShell = "true";
    return () => {
      delete root.dataset.desktopShell;
    };
  }, []);

  // Load app metadata and window maximize state + subscribe to changes.
  useEffect(() => {
    let active = true;

    if (!initialAppInfo) {
      invokeBridge(
        () => bridge.getAppInfo(),
        (res) => {
          if (active && res.ok) {
            setAppInfo(res.data);
          }
        },
      );
    }

    if (typeof bridge.isMaximized === "function") {
      invokeBridge(
        () => bridge.isMaximized?.(),
        (res) => {
          if (active && res.ok) {
            setIsMaximized(res.data.isMaximized);
          }
        },
      );
    }

    const unsubscribe =
      typeof bridge.onMaximizedChange === "function"
        ? bridge.onMaximizedChange((next) => {
            if (active) {
              setIsMaximized(next);
            }
          })
        : undefined;

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [bridge, initialAppInfo]);

  // Clear pending long-press timer on unmount.
  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  const handleSoftReload = useCallback(() => {
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  }, []);

  const handleHardReload = useCallback(() => {
    if (bridge.reloadWindow) {
      invokeBridge(() => bridge.reloadWindow?.());
    } else {
      handleSoftReload();
    }
  }, [bridge, handleSoftReload]);

  const handleReloadPointerDown = useCallback(() => {
    longPressTriggeredRef.current = false;
    clearLongPressTimer();
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = true;
      longPressTimerRef.current = null;
      handleHardReload();
    }, LONG_PRESS_MS);
  }, [clearLongPressTimer, handleHardReload]);

  const handleReloadPointerUp = useCallback(() => {
    clearLongPressTimer();
  }, [clearLongPressTimer]);

  const handleReloadClick = useCallback(() => {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }
    handleSoftReload();
  }, [handleSoftReload]);

  const handleOpenBooksFolder = useCallback(() => {
    invokeBridge(() => bridge.openFolder?.({ target: "library" }));
  }, [bridge]);

  const handleOpenUserDataFolder = useCallback(() => {
    invokeBridge(() => bridge.openFolder?.({ target: "userData" }));
    setAboutOpen(false);
  }, [bridge]);

  const handleMinimize = useCallback(() => {
    invokeBridge(() => bridge.minimizeWindow?.());
  }, [bridge]);

  const handleMaximizeToggle = useCallback(() => {
    invokeBridge(
      () => bridge.maximizeWindow?.(),
      (res) => {
        if (res != null && res.ok) {
          setIsMaximized(res.data.isMaximized);
        }
      },
    );
  }, [bridge]);

  const handleClose = useCallback(() => {
    invokeBridge(() => bridge.closeWindow?.());
  }, [bridge]);

  const handleContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      setAboutOpen(false);
      openContextMenu(event, {
        label: "Window actions",
        appendGlobal: false,
        items: [
          {
            kind: "action",
            id: "titlebar-refresh",
            label: "Refresh",
            onSelect: handleSoftReload,
          },
          {
            kind: "action",
            id: "titlebar-force-reload",
            label: "Force Reload",
            onSelect: handleHardReload,
          },
          {
            kind: "action",
            id: "titlebar-open-books",
            label: "Open Books Folder",
            onSelect: handleOpenBooksFolder,
          },
          { kind: "separator", id: "titlebar-sep-1" },
          {
            kind: "action",
            id: "titlebar-minimize",
            label: "Minimize",
            onSelect: handleMinimize,
          },
          {
            kind: "action",
            id: "titlebar-maximize",
            label: isMaximized ? "Restore" : "Maximize",
            onSelect: handleMaximizeToggle,
          },
          {
            kind: "action",
            id: "titlebar-about",
            label: "About",
            onSelect: () => setAboutOpen(true),
          },
          { kind: "separator", id: "titlebar-sep-2" },
          {
            kind: "action",
            id: "titlebar-close",
            label: "Close",
            destructive: true,
            onSelect: handleClose,
          },
        ],
      });
    },
    [
      handleClose,
      handleHardReload,
      handleMaximizeToggle,
      handleMinimize,
      handleOpenBooksFolder,
      handleSoftReload,
      isMaximized,
      openContextMenu,
    ],
  );

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: passive contextmenu handler for native-like titlebar
    <header
      data-desktop-titlebar="true"
      onContextMenu={handleContextMenu}
      style={DRAG_STYLE}
      className="sticky top-0 z-50 flex h-9 w-full shrink-0 select-none items-center border-b border-[var(--border)] bg-[var(--sidebar)] text-[var(--foreground)]"
    >
      {/* Left: app identity */}
      <div className="flex h-full min-w-0 items-center gap-1.5 pl-2.5 pr-1.5 sm:gap-2 sm:pl-3 sm:pr-2">
        <img
          src={resolvePublicAssetUrl("icons/favicon-32x32.png")}
          alt="Lector"
          width={18}
          height={18}
          draggable={false}
          className="size-[18px] shrink-0 rounded-sm"
        />
        <span className="truncate font-sans text-xs font-medium tracking-tight text-[var(--foreground)]">
          Lector
        </span>
      </div>

      {/* Center: draggable spacer; double-click toggles maximize/restore */}
      <div
        aria-hidden="true"
        onDoubleClick={handleMaximizeToggle}
        className="h-full flex-1"
        style={DRAG_STYLE}
      />

      {/* Right: actions and window controls */}
      <div className="flex h-full shrink-0 items-center" style={NO_DRAG_STYLE}>
        <button
          type="button"
          aria-label="Reload"
          title="Reload (press and hold to force reload)"
          onPointerDown={handleReloadPointerDown}
          onPointerUp={handleReloadPointerUp}
          onPointerLeave={handleReloadPointerUp}
          onPointerCancel={handleReloadPointerUp}
          onClick={handleReloadClick}
          className="inline-flex h-full w-8 items-center justify-center text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ns-accent)] sm:w-9"
        >
          <RotateCw className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </button>

        <button
          type="button"
          aria-label="Open Books Folder"
          title="Open Books Folder"
          onClick={handleOpenBooksFolder}
          className="inline-flex h-full w-8 items-center justify-center text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ns-accent)] sm:w-9"
        >
          <FolderOpen className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </button>

        <Popover open={aboutOpen} onOpenChange={setAboutOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="About Lector"
              title="About Lector"
              className="inline-flex h-full w-8 items-center justify-center text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ns-accent)] sm:w-9"
            >
              <Info className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            sideOffset={4}
            role="dialog"
            aria-label="About Lector"
            className="w-64 max-w-[calc(100vw-1.5rem)] rounded-lg p-3 text-xs text-[var(--popover-foreground)]"
          >
            <div className="mb-2 flex items-center justify-between border-b border-[var(--border)] pb-2">
              <span className="font-medium text-[var(--foreground)]">
                {appInfo?.appName ?? "Lector"}
              </span>
              <span className="text-[var(--muted-foreground)]">v{appInfo?.version ?? "—"}</span>
            </div>
            <dl className="space-y-1 text-[11px]">
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--muted-foreground)]">Electron</dt>
                <dd className="font-mono text-[var(--foreground)]">
                  {appInfo?.electronVersion ?? "—"}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[var(--muted-foreground)]">Platform</dt>
                <dd className="font-mono text-[var(--foreground)]">
                  {appInfo ? `${appInfo.platform} (${appInfo.arch})` : "—"}
                </dd>
              </div>
            </dl>
            <button
              type="button"
              onClick={handleOpenUserDataFolder}
              className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-soft)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)]"
            >
              <FolderOpen className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              Open App Data Folder
            </button>
          </PopoverContent>
        </Popover>

        <span aria-hidden="true" className="mx-1 h-4 w-px bg-[var(--border)]" />

        <button
          type="button"
          aria-label="Minimize"
          title="Minimize"
          onClick={handleMinimize}
          className="inline-flex h-full w-9 items-center justify-center text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ns-accent)] sm:w-11"
        >
          <Minus className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </button>

        <button
          type="button"
          aria-label={isMaximized ? "Restore" : "Maximize"}
          title={isMaximized ? "Restore" : "Maximize"}
          onClick={handleMaximizeToggle}
          className="inline-flex h-full w-9 items-center justify-center text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ns-accent)] sm:w-11"
        >
          {isMaximized ? (
            <Copy className="size-3" strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Square className="size-3" strokeWidth={1.75} aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          aria-label="Close"
          title="Close"
          onClick={handleClose}
          className="inline-flex h-full w-9 items-center justify-center text-[var(--muted-foreground)] transition-colors hover:bg-[var(--destructive)] hover:text-[var(--primary-foreground)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--destructive)] sm:w-11"
        >
          <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}

export function DesktopTitleBar({
  bridge: bridgeProp,
  initialAppInfo = null,
  initialMaximized = false,
}: DesktopTitleBarProps) {
  const bridge = bridgeProp !== undefined ? bridgeProp : getDesktopBridge();
  if (bridge?.isElectron !== true) {
    return null;
  }
  return (
    <ContextMenuProvider>
      <DesktopTitleBarInner
        bridge={bridge}
        initialAppInfo={initialAppInfo}
        initialMaximized={initialMaximized}
      />
    </ContextMenuProvider>
  );
}
