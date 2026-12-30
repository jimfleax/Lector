import type { DesktopLibraryInfo } from "@lector/contracts";
import { FolderOpen, HardDrive, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button.js";
import { type DesktopIpcResult, getDesktopBridge } from "../desktop-bridge.js";
import { SettingsAlert, SettingsCard } from "./SettingsPrimitives.js";

interface DesktopStorageBridge {
  readonly getLibraryInfo: () => Promise<DesktopIpcResult<DesktopLibraryInfo>>;
  readonly openFolder: (input: {
    readonly target: "library" | "userData";
  }) => Promise<DesktopIpcResult<{ readonly opened: boolean }>>;
}

function getDesktopStorageBridge(): DesktopStorageBridge | null {
  const bridge = getDesktopBridge();
  if (
    !bridge ||
    typeof bridge.getLibraryInfo !== "function" ||
    typeof bridge.openFolder !== "function"
  ) {
    return null;
  }
  return bridge as DesktopStorageBridge;
}

function mapDesktopStorageError(code: string | undefined, fallback: string): string {
  switch (code) {
    case "ENOENT":
      return "That folder couldn't be found on this computer.";
    case "EACCES":
    case "EPERM":
      return "Lector doesn't have permission to access that folder.";
    default:
      return fallback;
  }
}

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  const units = ["KB", "MB", "GB", "TB"] as const;
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(1)} ${units[unitIndex]}`;
}

const FORMAT_META: ReadonlyArray<{
  readonly key: keyof DesktopLibraryInfo["byFormat"];
  readonly label: string;
  readonly barColor: string;
}> = [
  { key: "epub", label: "EPUB", barColor: "var(--ns-accent)" },
  { key: "pdf", label: "PDF", barColor: "color-mix(in srgb, var(--ns-accent) 72%, var(--border))" },
  {
    key: "txt",
    label: "TXT",
    barColor: "color-mix(in srgb, var(--muted-foreground) 75%, var(--border))",
  },
  { key: "html", label: "HTML", barColor: "var(--border)" },
];

export interface DesktopStoragePanelProps {
  /** Optional preloaded metrics (useful for tests/SSR). */
  readonly initialInfo?: DesktopLibraryInfo | null;
  /** Optional preloaded safe error message (useful for tests/SSR). */
  readonly initialError?: string | null;
}

/**
 * Displays Electron desktop filesystem storage metrics and folder reveal actions.
 * Returns `null` in regular web browsers where `window.lectorDesktop` does not expose
 * `getLibraryInfo` and `openFolder`.
 */
export function DesktopStoragePanel(props: DesktopStoragePanelProps = {}) {
  const { initialInfo = null, initialError = null } = props;
  const bridge = getDesktopStorageBridge();
  const [info, setInfo] = useState<DesktopLibraryInfo | null>(initialInfo);
  const [loading, setLoading] = useState(
    bridge !== null && initialInfo === null && initialError === null,
  );
  const [error, setError] = useState<string | null>(initialError);
  const [openingTarget, setOpeningTarget] = useState<"library" | "userData" | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadInfo = useCallback(async () => {
    const activeBridge = getDesktopStorageBridge();
    if (!activeBridge) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await activeBridge.getLibraryInfo();
      if (!mountedRef.current) {
        return;
      }
      if (result.ok) {
        setInfo(result.data);
      } else {
        setError(
          mapDesktopStorageError(
            result.error?.code,
            "Couldn't check how much space Lector is using on this computer. Please try again.",
          ),
        );
      }
    } catch {
      if (!mountedRef.current) {
        return;
      }
      setError("Couldn't check how much space Lector is using on this computer. Please try again.");
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!bridge || initialInfo !== null || initialError !== null) {
      return;
    }
    void loadInfo();
  }, [bridge, initialError, initialInfo, loadInfo]);

  const handleOpenFolder = useCallback(async (target: "library" | "userData") => {
    const activeBridge = getDesktopStorageBridge();
    if (!activeBridge) {
      return;
    }
    setOpeningTarget(target);
    setError(null);
    try {
      const result = await activeBridge.openFolder({ target });
      if (!mountedRef.current) {
        return;
      }
      if (!result.ok) {
        setError(
          mapDesktopStorageError(
            result.error?.code,
            "Couldn't open that folder. Please try again.",
          ),
        );
      }
    } catch {
      if (!mountedRef.current) {
        return;
      }
      setError("Couldn't open that folder. Please try again.");
    } finally {
      if (mountedRef.current) {
        setOpeningTarget(null);
      }
    }
  }, []);

  if (!bridge) {
    return null;
  }

  const totalBookBytes = info?.totalBytes ?? 0;

  return (
    <SettingsCard headingId="desktop-storage-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h3
            id="desktop-storage-heading"
            className="m-0 flex items-center gap-2 font-display text-[1.25rem] font-normal leading-snug text-[var(--foreground)] sm:text-[1.5rem]"
          >
            <HardDrive
              className="size-5 text-[var(--ns-accent)]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            Desktop storage
          </h3>
          <p className="m-0 font-sans text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]">
            See how much space your Lector books and settings use on this computer.
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={loading}
          onClick={() => void loadInfo()}
        >
          <RefreshCw
            className={`size-4${loading ? " animate-spin" : ""}`}
            strokeWidth={1.75}
            aria-hidden="true"
          />
          Refresh
        </Button>
      </div>

      {error && <SettingsAlert message={error} />}

      {loading && !info ? (
        <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
          Loading local storage info…
        </p>
      ) : info ? (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-[12px] bg-[var(--background)] px-4 py-3">
              <div className="font-sans text-[0.75rem] text-[var(--muted-foreground)]">
                App storage
              </div>
              <div className="mt-1 font-sans text-[1.125rem] font-medium tabular-nums text-[var(--foreground)]">
                {formatStorageBytes(info.userDataBytes)}
              </div>
            </div>
            <div className="rounded-[12px] bg-[var(--background)] px-4 py-3">
              <div className="font-sans text-[0.75rem] text-[var(--muted-foreground)]">
                Books folder
              </div>
              <div className="mt-1 font-sans text-[1.125rem] font-medium tabular-nums text-[var(--foreground)]">
                {formatStorageBytes(info.totalBytes)}
              </div>
            </div>
            <div className="rounded-[12px] bg-[var(--background)] px-4 py-3">
              <div className="font-sans text-[0.75rem] text-[var(--muted-foreground)]">
                Stored books
              </div>
              <div className="mt-1 font-sans text-[1.125rem] font-medium tabular-nums text-[var(--foreground)]">
                {info.bookCount}
              </div>
            </div>
          </div>

          {info.bookCount === 0 ? (
            <p className="m-0 rounded-[12px] bg-[var(--background)] px-4 py-3 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
              No books stored in the desktop library folder yet.
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              <div
                role="img"
                aria-label="Storage breakdown by format"
                className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--border)]"
              >
                {FORMAT_META.map((format) => {
                  const bucket = info.byFormat[format.key];
                  if (bucket.bytes <= 0 || totalBookBytes <= 0) {
                    return null;
                  }
                  const pct = Math.max(1, (bucket.bytes / totalBookBytes) * 100);
                  return (
                    <div
                      key={format.key}
                      title={`${format.label}: ${formatStorageBytes(bucket.bytes)}`}
                      style={{ width: `${pct}%`, backgroundColor: format.barColor }}
                    />
                  );
                })}
              </div>

              <ul className="m-0 grid list-none grid-cols-2 gap-2 p-0 sm:grid-cols-4">
                {FORMAT_META.map((format) => {
                  const bucket = info.byFormat[format.key];
                  return (
                    <li
                      key={format.key}
                      className="flex flex-col gap-0.5 rounded-[10px] bg-[var(--background)] px-3 py-2"
                    >
                      <span className="flex items-center gap-1.5 font-sans text-[0.75rem] font-medium text-[var(--foreground)]">
                        <span
                          aria-hidden="true"
                          className="inline-block size-2 rounded-full"
                          style={{ backgroundColor: format.barColor }}
                        />
                        {format.label}
                      </span>
                      <span className="font-sans text-[0.75rem] tabular-nums text-[var(--muted-foreground)]">
                        {bucket.count} · {formatStorageBytes(bucket.bytes)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <div className="flex flex-col gap-2">
            <div className="flex flex-col gap-1">
              <span className="font-sans text-[0.75rem] text-[var(--muted-foreground)]">
                Books folder location
              </span>
              <code
                data-selectable="true"
                title={info.libraryDir}
                className="select-text block truncate rounded-[10px] bg-[var(--background)] px-3 py-2 font-mono text-[0.75rem] text-[var(--foreground)]"
              >
                {info.libraryDir}
              </code>
            </div>
            <div className="flex flex-col gap-1">
              <span className="font-sans text-[0.75rem] text-[var(--muted-foreground)]">
                App data folder location
              </span>
              <code
                data-selectable="true"
                title={info.userDataDir}
                className="select-text block truncate rounded-[10px] bg-[var(--background)] px-3 py-2 font-mono text-[0.75rem] text-[var(--foreground)]"
              >
                {info.userDataDir}
              </code>
            </div>
          </div>
        </>
      ) : null}

      <div className="mt-auto flex flex-wrap items-center gap-2.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={openingTarget !== null}
          onClick={() => void handleOpenFolder("library")}
        >
          <FolderOpen className="size-4" strokeWidth={1.75} aria-hidden="true" />
          Open Books Folder
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={openingTarget !== null}
          onClick={() => void handleOpenFolder("userData")}
        >
          <FolderOpen className="size-4" strokeWidth={1.75} aria-hidden="true" />
          Open App Data Folder
        </Button>
      </div>
    </SettingsCard>
  );
}
