import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ReaderBottomBar } from "./ReaderBottomBar.js";
import { CloudSyncConflictBanner, ReturnPositionPill } from "./ReturnPositionPill.js";
import {
  MAX_JUMP_DOTS,
  RETURN_ANCHOR_STORAGE_PREFIX,
  RETURN_JUMP_THRESHOLD,
  clearReturnState,
  commitStayHere,
  declineCloudSync,
  detectCloudProgressConflict,
  formatReturnAnchorLabel,
  formatReturnDelta,
  getReturnAnchorStorageKey,
  isSignificantJump,
  loadReturnState,
  recordTemporaryJump,
  resolveProgressToPersist,
  resolveReturnToOrigin,
  saveReturnState,
} from "./return-anchor-store.js";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => Array.from(map.keys())[index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

function createBrokenStorage(): Storage {
  return {
    length: 0,
    clear: () => {
      throw new Error("denied");
    },
    getItem: () => {
      throw new Error("denied");
    },
    key: () => null,
    removeItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("quota");
    },
  };
}

describe("return-anchor-store", () => {
  it("locks the first jump origin and preserves it across multiple exploratory jumps", () => {
    const storage = createMemoryStorage();
    const bookId = "book-1";

    const first = recordTemporaryJump(bookId, {
      origin: { progress: 0.24, locator: "cfi-ch3", chapterLabel: "Chapter 3" },
      destination: { progress: 0.62, locator: "cfi-ch9", chapterLabel: "Chapter 9" },
      source: "toc",
      now: "2026-12-30T10:00:00.000Z",
      storage,
    });

    expect(first.active?.progress).toBe(0.24);
    expect(first.active?.locator).toBe("cfi-ch3");
    expect(first.active?.chapterLabel).toBe("Chapter 3");
    expect(first.active?.source).toBe("jump");
    expect(first.active?.jumpSource).toBe("toc");
    expect(first.recentDots).toHaveLength(1);

    const second = recordTemporaryJump(bookId, {
      origin: { progress: 0.62, locator: "cfi-ch9", chapterLabel: "Chapter 9" },
      destination: { progress: 0.91, locator: "cfi-ack", chapterLabel: "Acknowledgments" },
      source: "footnote",
      now: "2026-12-30T10:01:00.000Z",
      storage,
    });

    expect(second.active?.progress).toBe(0.24);
    expect(second.active?.locator).toBe("cfi-ch3");
    expect(second.recentDots.map((dot) => dot.progress)).toEqual([0.24, 0.62]);

    const third = recordTemporaryJump(bookId, {
      origin: { progress: 0.91, locator: "cfi-ack", chapterLabel: "Acknowledgments" },
      destination: { progress: 0.05, locator: "cfi-intro", chapterLabel: "Intro" },
      source: "jump-dialog",
      now: "2026-12-30T10:02:00.000Z",
      storage,
    });

    expect(third.active?.progress).toBe(0.24);
    expect(third.recentDots.map((dot) => dot.progress)).toEqual([0.24, 0.62, 0.91]);
  });

  it("ignores tiny jumps below RETURN_JUMP_THRESHOLD on the same locator or location", () => {
    const storage = createMemoryStorage();
    const bookId = "book-tiny";

    expect(RETURN_JUMP_THRESHOLD).toBe(0.005);
    expect(
      isSignificantJump(
        { progress: 0.5, locator: "cfi-same" },
        { progress: 0.504, locator: "cfi-same" },
      ),
    ).toBe(false);
    expect(isSignificantJump({ progress: 0.5 }, { progress: 0.504 })).toBe(false);
    expect(isSignificantJump({ progress: 0.5 }, { progress: 0.505 })).toBe(true);
    expect(
      isSignificantJump({ progress: 0.5, locator: "cfi-a" }, { progress: 0.501, locator: "cfi-b" }),
    ).toBe(true);

    const unchanged = recordTemporaryJump(bookId, {
      origin: { progress: 0.5, locator: "cfi-same" },
      destination: { progress: 0.502, locator: "cfi-same" },
      storage,
    });
    expect(unchanged.active).toBeNull();
    expect(unchanged.recentDots).toEqual([]);
    expect(storage.getItem(getReturnAnchorStorageKey(bookId))).toBeNull();
  });

  it("caps recent jump trail dots at MAX_JUMP_DOTS", () => {
    const storage = createMemoryStorage();
    const bookId = "book-trail";
    expect(MAX_JUMP_DOTS).toBe(5);

    for (let i = 1; i <= 8; i += 1) {
      recordTemporaryJump(bookId, {
        origin: { progress: i * 0.1, chapterLabel: `Chapter ${i}` },
        destination: { progress: Math.min(1, i * 0.1 + 0.08) },
        now: `2026-12-30T10:0${i}:00.000Z`,
        storage,
      });
    }

    const loaded = loadReturnState(bookId, storage);
    expect(loaded.active?.progress).toBeCloseTo(0.1, 5);
    expect(loaded.recentDots).toHaveLength(MAX_JUMP_DOTS);
    expect(loaded.recentDots.map((dot) => Number(dot.progress.toFixed(1)))).toEqual([
      0.4, 0.5, 0.6, 0.7, 0.8,
    ]);
  });

  it("persists per book and recovers safely from corruption or storage errors", () => {
    const storage = createMemoryStorage();
    expect(getReturnAnchorStorageKey("abc")).toBe(`${RETURN_ANCHOR_STORAGE_PREFIX}abc`);

    recordTemporaryJump("book-a", {
      origin: { progress: 0.3, label: "p. 42" },
      destination: { progress: 0.8 },
      storage,
    });
    expect(loadReturnState("book-a", storage).active?.progress).toBe(0.3);
    expect(loadReturnState("book-b", storage).active).toBeNull();

    storage.setItem(getReturnAnchorStorageKey("book-corrupt"), "{not-valid-json");
    expect(loadReturnState("book-corrupt", storage)).toEqual({ active: null, recentDots: [] });

    storage.setItem(
      getReturnAnchorStorageKey("book-bad-shape"),
      JSON.stringify({ active: { progress: "nope" }, recentDots: "not-an-array" }),
    );
    expect(loadReturnState("book-bad-shape", storage)).toEqual({ active: null, recentDots: [] });

    const broken = createBrokenStorage();
    expect(loadReturnState("book-a", broken)).toEqual({ active: null, recentDots: [] });
    expect(saveReturnState("book-a", { active: null, recentDots: [] }, broken)).toBe(false);
    expect(() => clearReturnState("book-a", broken)).not.toThrow();
    expect(loadReturnState("book-a", null)).toEqual({ active: null, recentDots: [] });
  });

  it("guards persisted progress with resolveProgressToPersist for both jump and cloud-sync", () => {
    const jumpAnchor = {
      progress: 0.31,
      source: "jump" as const,
      createdAt: "2026-12-30T10:00:00.000Z",
    };
    expect(resolveProgressToPersist(0.95, jumpAnchor)).toBe(0.31);
    expect(resolveProgressToPersist(0.95, null)).toBe(0.95);
    expect(resolveProgressToPersist(1.5, undefined)).toBe(1);
    expect(resolveProgressToPersist(Number.NaN, null)).toBe(0);

    const cloudAnchor = {
      progress: 0.68,
      source: "cloud-sync" as const,
      cloudAnchor: { progress: 0.68, label: "Chapter 10" },
      createdAt: "2026-12-30T10:00:00.000Z",
    };
    expect(resolveProgressToPersist(0.25, cloudAnchor)).toBe(0.68);
  });

  it("clears state on resolveReturnToOrigin and returns mutateCloud flag on commitStayHere", () => {
    const storage = createMemoryStorage();
    recordTemporaryJump("book-return", {
      origin: { progress: 0.22, chapterLabel: "Chapter 2" },
      destination: { progress: 0.77 },
      storage,
    });

    const returned = resolveReturnToOrigin("book-return", storage);
    expect(returned.anchor?.progress).toBe(0.22);
    expect(returned.state).toEqual({ active: null, recentDots: [] });
    expect(loadReturnState("book-return", storage)).toEqual({ active: null, recentDots: [] });

    recordTemporaryJump("book-stay", {
      origin: { progress: 0.18, pageNumber: 12 },
      destination: { progress: 0.65 },
      storage,
    });
    const stayedJump = commitStayHere("book-stay", undefined, storage);
    expect(stayedJump.mutateCloud).toBe(false);
    expect(stayedJump.state).toEqual({ active: null, recentDots: [] });
    expect(loadReturnState("book-stay", storage)).toEqual({ active: null, recentDots: [] });

    const declined = declineCloudSync(
      "book-cloud",
      { progress: 0.72, label: "Chapter 12", createdAt: "2026-12-30T11:00:00.000Z" },
      storage,
    );
    expect(declined.active?.source).toBe("cloud-sync");
    const stayedCloud = commitStayHere("book-cloud", declined.active, storage);
    expect(stayedCloud.mutateCloud).toBe(true);
    expect(stayedCloud.anchor?.progress).toBe(0.72);
    expect(loadReturnState("book-cloud", storage)).toEqual({ active: null, recentDots: [] });
  });

  it("detects cloud progress conflicts and persists declined cloud-sync anchors", () => {
    const storage = createMemoryStorage();

    expect(detectCloudProgressConflict({ progress: 0.4 }, { progress: 0.404 })).toBeNull();

    const ahead = detectCloudProgressConflict(
      { progress: 0.4, label: "p. 80" },
      { progress: 0.65, label: "p. 130" },
    );
    expect(ahead?.direction).toBe("ahead");
    expect(ahead?.delta).toBeCloseTo(0.25, 5);

    const behind = detectCloudProgressConflict({ progress: 0.7 }, { progress: 0.25 });
    expect(behind?.direction).toBe("behind");
    expect(behind?.delta).toBeCloseTo(-0.45, 5);

    declineCloudSync(
      "book-decline",
      {
        progress: 0.65,
        locator: "cfi-130",
        label: "p. 130",
        createdAt: "2026-12-30T12:00:00.000Z",
      },
      storage,
    );
    const reloaded = loadReturnState("book-decline", storage);
    expect(reloaded.active?.source).toBe("cloud-sync");
    expect(reloaded.active?.progress).toBe(0.65);
    expect(reloaded.active?.cloudAnchor?.locator).toBe("cfi-130");
  });

  it("formats return labels and deltas consistently", () => {
    expect(formatReturnAnchorLabel({ progress: 0.42, label: "Footnote 3" })).toBe("Footnote 3");
    expect(formatReturnAnchorLabel({ progress: 0.42, pageNumber: 108 })).toBe("p. 108");
    expect(formatReturnAnchorLabel({ progress: 0.42, chapterLabel: "Chapter IV" })).toBe(
      "Chapter IV",
    );
    expect(formatReturnAnchorLabel({ progress: 0.426 })).toBe("43%");

    expect(formatReturnDelta(0.7, 0.5)).toBe("20% ahead");
    expect(formatReturnDelta(0.3, 0.5)).toBe("20% back");
    expect(formatReturnDelta(0.502, 0.5)).toBe("");
  });
});

describe("ReturnPositionPill, CloudSyncConflictBanner & ReaderBottomBar integration", () => {
  it("renders ReturnPositionPill for jump and cloud-sync sources", () => {
    const jumpHtml = renderToStaticMarkup(
      createElement(ReturnPositionPill, {
        returnAnchor: {
          progress: 0.25,
          chapterLabel: "Chapter 2",
          source: "jump",
          createdAt: "2026-12-30T10:00:00.000Z",
        },
        currentProgress: 0.65,
        onReturn: vi.fn(),
        onStayHere: vi.fn(),
      }),
    );

    expect(jumpHtml).toContain('data-slot="return-position-pill"');
    expect(jumpHtml).toContain('data-source="jump"');
    expect(jumpHtml).toContain('aria-label="Temporary reading position"');
    expect(jumpHtml).toContain("Back to Chapter 2");
    expect(jumpHtml).toContain("40% ahead");
    expect(jumpHtml).toContain("Stay here");

    const cloudHtml = renderToStaticMarkup(
      createElement(ReturnPositionPill, {
        returnAnchor: {
          progress: 0.72,
          label: "Chapter 12",
          source: "cloud-sync",
          createdAt: "2026-12-30T10:00:00.000Z",
        },
        currentProgress: 0.25,
        onReturn: vi.fn(),
        onStayHere: vi.fn(),
      }),
    );

    expect(cloudHtml).toContain('data-source="cloud-sync"');
    expect(cloudHtml).toContain("Go to synced Chapter 12");
    expect(cloudHtml).toContain("update cloud progress");
    expect(cloudHtml).toContain("47% back");
  });

  it("renders CloudSyncConflictBanner with move and stay actions", () => {
    const html = renderToStaticMarkup(
      createElement(CloudSyncConflictBanner, {
        conflict: {
          local: { progress: 0.2, label: "p. 40" },
          cloud: { progress: 0.6, label: "p. 120" },
          delta: 0.4,
          direction: "ahead",
        },
        onMoveToSynced: vi.fn(),
        onStayHere: vi.fn(),
      }),
    );

    expect(html).toContain('data-slot="cloud-sync-conflict-banner"');
    expect(html).toContain("p. 120");
    expect(html).toContain("40% ahead");
    expect(html).toContain("Move to synced");
    expect(html).toContain("Stay here");
  });

  it("renders ReaderBottomBar return anchor dot, trail dots, and pill cleanly", () => {
    const html = renderToStaticMarkup(
      createElement(ReaderBottomBar, {
        progress: 0.72,
        onSeekProgress: vi.fn(),
        returnAnchor: {
          progress: 0.25,
          label: "p. 42",
          source: "jump",
          createdAt: "2026-12-30T10:00:00.000Z",
        },
        recentJumpDots: [
          {
            id: "dot-origin",
            progress: 0.25,
            label: "p. 42",
            createdAt: "2026-12-30T10:00:00.000Z",
          },
          {
            id: "dot-mid",
            progress: 0.5,
            label: "p. 98",
            createdAt: "2026-12-30T10:01:00.000Z",
          },
        ],
        onReturnToPrevious: vi.fn(),
        onStayHere: vi.fn(),
        onJumpToDot: vi.fn(),
      }),
    );

    expect(html).toContain('data-slot="reader-bottom-bar-container"');
    expect(html).toContain('data-slot="return-position-pill"');
    expect(html).toContain("Back to p. 42");
    expect(html).toContain("Stay here");
    expect(html).toContain('data-slot="return-anchor-dot"');
    expect(html).toContain('aria-label="Return to p. 42"');
    expect(html).toContain('data-slot="recent-jump-dot"');
    expect(html).toContain('aria-label="Jump to previous position: p. 98"');
    // Overlapping dot at 0.25 should be skipped so return-anchor-dot isn't duplicated
    expect(html).not.toContain('aria-label="Jump to previous position: p. 42"');
  });

  it("keeps ReaderBottomBar backward compatible when return props are omitted", () => {
    const html = renderToStaticMarkup(
      createElement(ReaderBottomBar, {
        progress: 0.43,
      }),
    );

    expect(html).toContain('data-slot="reader-bottom-bar"');
    expect(html).not.toContain('data-slot="reader-bottom-bar-container"');
    expect(html).not.toContain('data-slot="return-position-pill"');
    expect(html).not.toContain('data-slot="return-anchor-dot"');
    expect(html).not.toContain('data-slot="recent-jump-dot"');
  });
});
