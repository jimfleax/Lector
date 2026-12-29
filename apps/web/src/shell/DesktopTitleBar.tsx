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
import { type LectorDesktopBridge, getDesktopBridge } from "@/desktop-bridge.js";

const DRAG_STYLE = { WebkitAppRegion: "drag" } as CSSProperties;
const NO_DRAG_STYLE = { WebkitAppRegion: "no-drag" } as CSSProperties;
const LONG_PRESS_MS = 600;

export interface DesktopTitleBarProps {
  readonly bridge?: LectorDesktopBridge | null | undefined;
  readonly initialAppInfo?: DesktopAppInfo | null | undefined;
  readonly initialMaximized?: boolean | undefined;
}

export function DesktopTitleBar({
  bridge: bridgeProp,
  initialAppInfo = null,
  initialMaximized = false,
}: DesktopTitleBarProps) {
  const bridge = bridgeProp !== undefined ? bridgeProp : getDesktopBridge();
  const isElectron = bridge?.isElectron === true;

  const [appInfo, setAppInfo] = useState<DesktopAppInfo | null>(initialAppInfo);
  const [isMaximized, setIsMaximized] = useState<boolean>(initialMaximized);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);

  const aboutRef = useRef<HTMLDivElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);

  // Sync dataset flag so CSS sticky headers offset cleanly below titlebar.
  useEffect(() => {
    if (!isElectron || typeof document === "undefined") {
      return;
    }
    const root = document.documentElement;
    root.dataset.desktopShell = "true";
    return () => {
      delete root.dataset.desktopShell;
    };
  }, [isElectron]);

  // Load app metadata and window maximize state + subscribe to changes.
  useEffect(() => {
    if (!isElectron || !bridge) {
      return;
    }
    let active = true;

    if (!initialAppInfo) {
      void bridge
        .getAppInfo()
        .then((res) => {
          if (active && res.ok) {
            setAppInfo(res.data);
          }
        })
        .catch(() => {
          // Ignore IPC failures during teardown.
        });
    }

    if (typeof bridge.isMaximized === "function") {
      void bridge
        .isMaximized()
        .then((res) => {
          if (active && res.ok) {
            setIsMaximized(res.data.isMaximized);
          }
        })
        .catch(() => {
          // Ignore IPC failures during teardown.
        });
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
  }, [isElectron, bridge, initialAppInfo]);

  // Close popover / context menu on outside click or Escape.
  useEffect(() => {
    if (!aboutOpen && !contextMenu) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAboutOpen(false);
        setContextMenu(null);
      }
    };

    const onPointerDown = (event: globalThis.MouseEvent) => {
      const target = event.target as Node | null;
      if (aboutOpen && aboutRef.current && target && !aboutRef.current.contains(target)) {
        setAboutOpen(false);
      }
      if (
        contextMenu &&
        contextMenuRef.current &&
        target &&
        !contextMenuRef.current.contains(target)
      ) {
        setContextMenu(null);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [aboutOpen, contextMenu]);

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
    if (bridge?.reloadWindow) {
      void bridge.reloadWindow();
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
    void bridge?.openFolder?.({ target: "library" });
  }, [bridge]);

  const handleOpenUserDataFolder = useCallback(() => {
    void bridge?.openFolder?.({ target: "userData" });
    setAboutOpen(false);
  }, [bridge]);

  const handleMinimize = useCallback(() => {
    void bridge?.minimizeWindow?.();
  }, [bridge]);

  const handleMaximizeToggle = useCallback(() => {
    void Promise.resolve(bridge?.maximizeWindow?.()).then((res) => {
      if (res && res.ok) {
        setIsMaximized(res.data.isMaximized);
      }
    });
  }, [bridge]);

  const handleClose = useCallback(() => {
    void bridge?.closeWindow?.();
  }, [bridge]);

  const handleContextMenu = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    event.preventDefault();
    setAboutOpen(false);
    setContextMenu({ x: event.clientX, y: event.clientY });
  }, []);

  if (!isElectron || !bridge) {
    return null;
  }

  return (
    <>
      <header
        data-desktop-titlebar="true"
        onContextMenu={handleContextMenu}
        style={DRAG_STYLE}
        className="sticky top-0 z-50 flex h-9 w-full shrink-0 select-none items-center border-b border-[var(--border)] bg-[var(--sidebar)] text-[var(--foreground)]"
      >
        {/* Left: app identity */}
        <div className="flex h-full items-center gap-2 pl-3 pr-2">
          <img
            src="/icons/favicon-32x32.png"
            alt="Lector"
            width={18}
            height={18}
            draggable={false}
            className="size-[18px] shrink-0 rounded-sm"
          />
          <span className="font-sans text-xs font-medium tracking-tight text-[var(--foreground)]">
            Lector
          </span>
          {appInfo?.signingStatus === "unsigned_alpha" && (
            <span className="rounded-sm bg-[var(--ns-accent)]/12 px-1.5 py-0.5 font-sans text-[10px] font-medium leading-none text-[var(--ns-accent)]">
              Alpha
            </span>
          )}
        </div>

        {/* Center: draggable spacer; double-click toggles maximize/restore */}
        <div
          aria-hidden="true"
          onDoubleClick={handleMaximizeToggle}
          className="h-full flex-1"
          style={DRAG_STYLE}
        />

        {/* Right: actions and window controls */}
        <div className="flex h-full items-center" style={NO_DRAG_STYLE}>
          <button
            type="button"
            aria-label="Reload"
            title="Reload (hold for hard reload)"
            onPointerDown={handleReloadPointerDown}
            onPointerUp={handleReloadPointerUp}
            onPointerLeave={handleReloadPointerUp}
            onPointerCancel={handleReloadPointerUp}
            onClick={handleReloadClick}
            className="inline-flex h-full w-9 items-center justify-center text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ns-accent)]"
          >
            <RotateCw className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-label="Open Books Folder"
            title="Open Books Folder"
            onClick={handleOpenBooksFolder}
            className="inline-flex h-full w-9 items-center justify-center text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ns-accent)]"
          >
            <FolderOpen className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>

          <div ref={aboutRef} className="relative h-full">
            <button
              type="button"
              aria-label="About Lector"
              aria-expanded={aboutOpen}
              aria-haspopup="dialog"
              title="About Lector"
              onClick={() => {
                setContextMenu(null);
                setAboutOpen((open) => !open);
              }}
              className="inline-flex h-full w-9 items-center justify-center text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ns-accent)]"
            >
              <Info className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>

            {aboutOpen && (
              <div
                role="dialog"
                aria-label="About Lector"
                className="lector-popover-surface absolute right-0 top-full z-50 mt-1 w-64 rounded-lg p-3 text-xs text-[var(--popover-foreground)]"
              >
                <div className="mb-2 flex items-center justify-between border-b border-[var(--border)] pb-2">
                  <span className="font-medium text-[var(--foreground)]">
                    {appInfo?.appName ?? "Lector"}
                  </span>
                  <span className="text-[var(--muted-foreground)]">
                    v{appInfo?.version ?? "—"}
                  </span>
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
                  <div className="flex justify-between gap-2">
                    <dt className="text-[var(--muted-foreground)]">Signing</dt>
                    <dd className="font-mono text-[var(--foreground)]">
                      {appInfo?.signingStatus ?? "—"}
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
              </div>
            )}
          </div>

          <span aria-hidden="true" className="mx-1 h-4 w-px bg-[var(--border)]" />

          <button
            type="button"
            aria-label="Minimize"
            title="Minimize"
            onClick={handleMinimize}
            className="inline-flex h-full w-11 items-center justify-center text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ns-accent)]"
          >
            <Minus className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-label={isMaximized ? "Restore" : "Maximize"}
            title={isMaximized ? "Restore" : "Maximize"}
            onClick={handleMaximizeToggle}
            className="inline-flex h-full w-11 items-center justify-center text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ns-accent)]"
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
            className="inline-flex h-full w-11 items-center justify-center text-[var(--muted-foreground)] transition-colors hover:bg-[#dc2626] hover:text-white focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#dc2626]"
          >
            <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      </header>

      {contextMenu && (
        <div
          ref={contextMenuRef}
          role="menu"
          aria-label="Window actions"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="lector-popover-surface fixed z-50 min-w-44 rounded-lg p-1 text-xs text-[var(--popover-foreground)]"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setContextMenu(null);
              handleSoftReload();
            }}
            className="flex w-full items-center rounded-md px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)]"
          >
            Refresh
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setContextMenu(null);
              handleHardReload();
            }}
            className="flex w-full items-center rounded-md px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)]"
          >
            Hard Reload
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setContextMenu(null);
              handleOpenBooksFolder();
            }}
            className="flex w-full items-center rounded-md px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)]"
          >
            Open Books Folder
          </button>
          <div role="separator" className="my-1 h-px bg-[var(--border)]" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setContextMenu(null);
              handleMinimize();
            }}
            className="flex w-full items-center rounded-md px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)]"
          >
            Minimize
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setContextMenu(null);
              handleMaximizeToggle();
            }}
            className="flex w-full items-center rounded-md px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)]"
          >
            {isMaximized ? "Restore" : "Maximize"}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setContextMenu(null);
              setAboutOpen(true);
            }}
            className="flex w-full items-center rounded-md px-2.5 py-1.5 text-left hover:bg-[var(--surface-hover)]"
          >
            About
          </button>
          <div role="separator" className="my-1 h-px bg-[var(--border)]" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setContextMenu(null);
              handleClose();
            }}
            className="flex w-full items-center rounded-md px-2.5 py-1.5 text-left text-[var(--destructive)] hover:bg-[var(--destructive-soft)]"
          >
            Close
          </button>
        </div>
      )}
    </>
  );
}
