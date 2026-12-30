import type {
  AnnotationRecord,
  BookRecord,
  ThemePreference,
  UserProfile,
  VocabularyEntry,
} from "@lector/contracts";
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
  readonly syncing?: boolean;
  readonly libraryApi: LibraryApiClient;
  readonly vocabularyApi: VocabularyApiClient;
  readonly annotationsApi: AnnotationsApiClient;
  readonly onOpenMobileNav: () => void;
  readonly onSelectTab: (tab: AppTab) => void;
  readonly onOpenBook: (book: BookRecord) => void;
  readonly onOpenVocabularyEntry?: (entry: VocabularyEntry) => void;
  readonly onOpenAnnotation?: (annotation: AnnotationRecord) => void;
  readonly onThemeChange: (theme: ThemePreference) => void;
  readonly onSignOut: () => void;
}

export function WorkspaceTopNav({
  user,
  theme,
  accountBusy = false,
  syncing = false,
  libraryApi,
  vocabularyApi,
  annotationsApi,
  onOpenMobileNav,
  onSelectTab,
  onOpenBook,
  onOpenVocabularyEntry,
  onOpenAnnotation,
  onThemeChange,
  onSignOut,
}: WorkspaceTopNavProps) {
  return (
    <header className="pt-safe sticky top-0 z-40 flex min-h-[var(--workspace-header-h)] w-full items-center justify-between gap-2 box-border border-b border-[var(--border)] bg-[var(--background)]/92 pr-[max(0.75rem,env(safe-area-inset-right))] pl-[max(0.75rem,env(safe-area-inset-left))] backdrop-blur-md sm:gap-4 sm:pr-[max(1.5rem,env(safe-area-inset-right))] sm:pl-[max(1.5rem,env(safe-area-inset-left))] lg:pr-[max(52px,env(safe-area-inset-right))] lg:pl-[max(52px,env(safe-area-inset-left))]">
      <div className="flex min-w-0 items-center gap-1.5 sm:gap-2.5">
        <button
          type="button"
          aria-label="Open navigation"
          onClick={onOpenMobileNav}
          className="touch-hit inline-flex size-9 shrink-0 cursor-pointer appearance-none items-center justify-center rounded-full border-0 bg-transparent p-0 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] lg:hidden"
        >
          <Menu className="size-5" strokeWidth={1.75} aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onSelectTab("home")}
          aria-label="Go to Lector home"
          className="lector-app-wordmark min-w-0 shrink cursor-pointer appearance-none border-0 bg-transparent p-0 text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--ring)]"
        >
          <span className="lector-app-wordmark-text">Lector</span>
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <GlobalSearchBar
          libraryApi={libraryApi}
          vocabularyApi={vocabularyApi}
          annotationsApi={annotationsApi}
          onOpenBook={onOpenBook}
          onSelectTab={onSelectTab}
          {...(onOpenVocabularyEntry ? { onOpenVocabularyEntry } : {})}
          {...(onOpenAnnotation ? { onOpenAnnotation } : {})}
        />
        <UserAvatarMenu
          user={user}
          theme={theme}
          busy={accountBusy}
          syncing={syncing}
          onThemeChange={onThemeChange}
          onSelectTab={onSelectTab}
          onSignOut={onSignOut}
        />
      </div>
    </header>
  );
}
