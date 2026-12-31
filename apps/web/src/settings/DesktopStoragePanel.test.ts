import type { DesktopLibraryInfo } from "@lector/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContextMenuProvider } from "@/components/ui/context-menu.js";
import {
  DesktopStoragePanel,
  type DesktopStoragePanelProps,
  formatStorageBytes,
} from "./DesktopStoragePanel.js";

function renderWithMenu(node: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(ContextMenuProvider, null, node));
}

const SAMPLE_INFO: DesktopLibraryInfo = {
  libraryDir: "/home/reader/.config/Lector/library",
  userDataDir: "/home/reader/.config/Lector",
  bookCount: 12,
  totalBytes: 15_728_640, // 15.0 MB
  userDataBytes: 20_971_520, // 20.0 MB
  byFormat: {
    epub: { count: 7, bytes: 8_388_608 },
    pdf: { count: 3, bytes: 6_291_456 },
    txt: { count: 1, bytes: 524_288 },
    html: { count: 1, bytes: 524_288 },
  },
};

describe("DesktopStoragePanel", () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
    vi.restoreAllMocks();
  });

  it("formats byte counts cleanly", () => {
    expect(formatStorageBytes(0)).toBe("0 B");
    expect(formatStorageBytes(512)).toBe("512 B");
    expect(formatStorageBytes(2048)).toBe("2.0 KB");
    expect(formatStorageBytes(1_048_576)).toBe("1.0 MB");
    expect(formatStorageBytes(1_073_741_824)).toBe("1.0 GB");
  });

  it("returns null in regular web browsers without window.lectorDesktop", () => {
    delete (globalThis as { window?: unknown }).window;
    const html = renderWithMenu(createElement(DesktopStoragePanel));
    expect(html).toBe("");

    (globalThis as { window?: unknown }).window = {};
    expect(renderWithMenu(createElement(DesktopStoragePanel))).toBe("");

    (globalThis as { window?: unknown }).window = { lectorDesktop: {} };
    expect(renderWithMenu(createElement(DesktopStoragePanel))).toBe("");
  });

  it("renders storage metrics, format breakdown, paths, and action buttons when desktop bridge exposes getLibraryInfo and openFolder", () => {
    (globalThis as { window?: unknown }).window = {
      lectorDesktop: {
        getLibraryInfo: vi.fn(async () => ({ ok: true, data: SAMPLE_INFO })),
        openFolder: vi.fn(async () => ({ ok: true, data: { opened: true } })),
      },
    };

    const html = renderWithMenu(
      createElement<DesktopStoragePanelProps>(DesktopStoragePanel, { initialInfo: SAMPLE_INFO }),
    );

    expect(html).toContain('id="desktop-storage-heading"');
    expect(html).toContain("20.0 MB");
    expect(html).toContain("15.0 MB");
    expect(html).toContain("12");
    expect(html).toContain("EPUB");
    expect(html).toContain("PDF");
    expect(html).toContain("TXT");
    expect(html).toContain("HTML");
    expect(html).toContain("8.0 MB");
    expect(html).toContain("6.0 MB");
    expect(html).toContain("512.0 KB");
    expect(html).toContain(SAMPLE_INFO.libraryDir);
    expect(html).toContain(SAMPLE_INFO.userDataDir);
    expect(html).toContain("Refresh");
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Storage breakdown by format"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("Open Books Folder");
    expect(html).toContain("Open App Data Folder");
    expect(html).toContain("--ns-accent");
  });

  it("renders empty state when bookCount is 0", () => {
    const emptyInfo: DesktopLibraryInfo = {
      libraryDir: "/home/reader/.config/Lector/library",
      userDataDir: "/home/reader/.config/Lector",
      bookCount: 0,
      totalBytes: 0,
      userDataBytes: 1024,
      byFormat: {
        epub: { count: 0, bytes: 0 },
        pdf: { count: 0, bytes: 0 },
        txt: { count: 0, bytes: 0 },
        html: { count: 0, bytes: 0 },
      },
    };
    (globalThis as { window?: unknown }).window = {
      lectorDesktop: {
        getLibraryInfo: vi.fn(async () => ({ ok: true, data: emptyInfo })),
        openFolder: vi.fn(async () => ({ ok: true, data: { opened: true } })),
      },
    };

    const html = renderWithMenu(
      createElement<DesktopStoragePanelProps>(DesktopStoragePanel, { initialInfo: emptyInfo }),
    );

    expect(html).toContain("No books stored in the desktop library folder yet.");
  });

  it("renders safe error state without leaking raw errors", () => {
    (globalThis as { window?: unknown }).window = {
      lectorDesktop: {
        getLibraryInfo: vi.fn(async () => ({ ok: false, error: { message: "ENOENT /secret" } })),
        openFolder: vi.fn(async () => ({ ok: true, data: { opened: true } })),
      },
    };

    const html = renderWithMenu(
      createElement<DesktopStoragePanelProps>(DesktopStoragePanel, {
        initialError:
          "Couldn't check how much space Lector is using on this computer. Please try again.",
      }),
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain("Couldn&#x27;t check how much space Lector is using on this computer.");
    expect(html).not.toContain("ENOENT");
    expect(html).not.toContain("/secret");
  });
});
