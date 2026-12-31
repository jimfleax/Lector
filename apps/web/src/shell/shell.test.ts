import type { UserProfile } from "@lector/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AnnotationsApiClient } from "../annotations/api.js";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { BookPoster } from "../components/BookPoster.js";
import { DottedProgressBar } from "../components/DottedProgressBar.js";
import type { LibraryApiClient } from "../library/api.js";
import { resolveEffectiveTheme } from "../theme/useThemePreference.js";
import type { VocabularyApiClient } from "../vocabulary/api.js";
import { getUserInitials } from "./UserAvatarMenu.js";
import { WorkspaceSidebar } from "./WorkspaceSidebar.js";
import { WorkspaceTopNav } from "./WorkspaceTopNav.js";

const ISO_NOW = "2026-12-28T10:00:00.000Z";

function makeUser(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    status: "active",
    displayName: "Asha Reader",
    email: "asha@example.com",
    interests: [],
    preferences: { theme: "system" },
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    ...overrides,
  };
}

describe("Workspace shell components", () => {
  it("renders WorkspaceTopNav with Lector wordmark, search icon button, and avatar trigger without SSR fetches", () => {
    const libraryApi = { listBooks: vi.fn() } as unknown as LibraryApiClient;
    const vocabularyApi = { listVocabulary: vi.fn() } as unknown as VocabularyApiClient;
    const annotationsApi = { listAnnotations: vi.fn() } as unknown as AnnotationsApiClient;

    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(WorkspaceTopNav, {
          user: makeUser(),
          theme: "system",
          libraryApi,
          vocabularyApi,
          annotationsApi,
          onOpenMobileNav: () => {},
          onSelectTab: () => {},
          onOpenBook: () => {},
          onThemeChange: () => {},
          onSignOut: () => {},
        }),
      ),
    );

    expect(html).toContain('class="lector-app-wordmark-text">Lector</span>');
    expect(html).not.toContain("<h1>Lector</h1>");
    expect(html).toContain('aria-label="Search"');
    expect(html).toContain('aria-label="Account menu"');
    expect(html).toContain("AR");
    expect(html).not.toContain('data-slot="avatar-sync-spinner"');
    expect(libraryApi.listBooks).not.toHaveBeenCalled();
    expect(vocabularyApi.listVocabulary).not.toHaveBeenCalled();
    expect(annotationsApi.listAnnotations).not.toHaveBeenCalled();
  });

  it("renders a rounded sync spinner ring around the avatar when syncing is true", () => {
    const libraryApi = { listBooks: vi.fn() } as unknown as LibraryApiClient;
    const vocabularyApi = { listVocabulary: vi.fn() } as unknown as VocabularyApiClient;
    const annotationsApi = { listAnnotations: vi.fn() } as unknown as AnnotationsApiClient;

    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(WorkspaceTopNav, {
          user: makeUser(),
          theme: "system",
          syncing: true,
          libraryApi,
          vocabularyApi,
          annotationsApi,
          onOpenMobileNav: () => {},
          onSelectTab: () => {},
          onOpenBook: () => {},
          onThemeChange: () => {},
          onSignOut: () => {},
        }),
      ),
    );

    expect(html).toContain('data-slot="avatar-sync-spinner"');
    expect(html).toContain('data-syncing="true"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('stroke-linecap="round"');
    expect(html).toContain("Syncing…");
  });

  it("renders WorkspaceSidebar with Primary nav and all 8 destinations without sync banner", () => {
    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(WorkspaceSidebar, {
          activeTab: "home",
          hasActiveBook: false,
          onSelectTab: () => {},
        }),
      ),
    );

    expect(html).toContain('aria-label="Primary"');
    expect(html).not.toContain('aria-label="Sync status"');
    expect(html).not.toContain("Up to date");
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('<a href="/"');
    expect(html).toContain('<a href="/library"');
    expect(html).toContain('<a href="/settings"');
    for (const label of [
      "Home",
      "Library",
      "Annotations",
      "Vocabulary",
      "Progress",
      "Discover",
      "Drive",
      "Settings",
    ]) {
      expect(html).toContain(label);
    }
  });

  it("derives user initials and effective theme safely", () => {
    expect(getUserInitials(makeUser({ displayName: "Asha Reader" }))).toBe("AR");
    expect(getUserInitials(makeUser({ displayName: "Tagore" }))).toBe("T");
    expect(getUserInitials(null)).toBe("R");

    expect(resolveEffectiveTheme("light", true)).toBe("light");
    expect(resolveEffectiveTheme("dark", false)).toBe("dark");
    expect(resolveEffectiveTheme("system", true)).toBe("dark");
    expect(resolveEffectiveTheme("system", false)).toBe("light");
  });

  it("renders BookPoster monogram and accessible DottedProgressBar", () => {
    const posterHtml = renderToStaticMarkup(
      createElement(BookPoster, { title: "The Discovery of India" }),
    );
    expect(posterHtml).toContain("DI");
    expect(posterHtml).toContain("lector-book-poster");

    const progressHtml = renderToStaticMarkup(
      createElement(DottedProgressBar, {
        title: "Gitanjali",
        progress: 0.65,
        fileSizeBytes: 500_000,
        format: "epub",
      }),
    );
    expect(progressHtml).toContain('role="progressbar"');
    expect(progressHtml).toContain('aria-valuenow="65"');
    expect(progressHtml).toContain("65%");
    expect(progressHtml).toContain("justify-end");
    expect(progressHtml).toContain("sm:size-[5px]");
  });
});
