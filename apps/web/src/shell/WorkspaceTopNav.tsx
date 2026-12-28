import type { BookRecord, ThemePreference, UserProfile } from "@lector/contracts";
import { Menu } from "lucide-react";
import type { AnnotationsApiClient } from "@/annotations/api.js";
import type { LibraryApiClient } from "@/library/api.js";
import type { AppTab } from "@/router.js";
import type { VocabularyApiClient } from "@/vocabulary/api.js";
import { GlobalSearchBar } from "./GlobalSearchBar.js";
import { UserAvatarMenu } from "./UserAvatarMenu.js";

export interface WorkspaceTopNavProps {
  readonly user: UserProfile | null;
  readonly theme: ThemePreference;
  readonly accountBusy?: boolean;
  readonly libraryApi: LibraryApiClient;
  readonly vocabularyApi: VocabularyApiClient;
  readonly annotationsApi: AnnotationsApiClient;
  readonly onOpenMobileNav: () => void;
  readonly onSelectTab: (tab: AppTab) => void;
  readonly onOpenBook: (book: BookRecord) => void;
  readonly onThemeChange: (theme: ThemePreference) => void;
  readonly onSignOut: () => void;
}

export function WorkspaceTopNav({
  user,
  theme,
  accountBusy = false,
  libraryApi,
  vocabularyApi,
  annotationsApi,
  onOpenMobileNav,
  onSelectTab,
  onOpenBook,
  onThemeChange,
  onSignOut,
}: WorkspaceTopNavProps) {
  return (
    <header
      className="sticky top-0 z-40 flex h-16 w-full items-center justify-between gap-4 box-border bg-[var(--background)]/92 px-4 backdrop-blur-md sm:px-6 lg:px-[52px]"
      style={{
        borderBottom: "1px solid var(--border)",
      }}
    >
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          aria-label="Open navigation"
          onClick={onOpenMobileNav}
          className="inline-flex size-9 cursor-pointer appearance-none items-center justify-center rounded-full border-0 bg-transparent p-0 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] lg:hidden"
        >
          <Menu className="size-5" strokeWidth={1.75} aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onSelectTab("home")}
          aria-label="Go to Lector home"
          className="lector-app-wordmark cursor-pointer appearance-none border-0 bg-transparent p-0 text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--ring)]"
        >
          <h1>Lector</h1>
        </button>
      </div>

      <div className="flex items-center gap-2">
        <GlobalSearchBar
          libraryApi={libraryApi}
          vocabularyApi={vocabularyApi}
          annotationsApi={annotationsApi}
          onOpenBook={onOpenBook}
          onSelectTab={onSelectTab}
        />
        <UserAvatarMenu
          user={user}
          theme={theme}
          busy={accountBusy}
          onThemeChange={onThemeChange}
          onSelectTab={onSelectTab}
          onSignOut={onSignOut}
        />
      </div>
    </header>
  );
}
