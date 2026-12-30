import type {
  BookFormat,
  CatalogBookDto,
  CatalogSourceStatus,
  DiscoveryInterest,
  DiscoverySuggestion,
} from "@lector/contracts";
import { ArrowUpRight, Copy, ExternalLink } from "lucide-react";
import { useState } from "react";
import { CatalogSearchPanel } from "../catalog/CatalogSearchPanel.js";
import { CatalogSuggestions } from "../catalog/CatalogSuggestions.js";
import type { CatalogSearchParams, CatalogSuggestionsParams } from "../catalog/catalog-api.js";
import { resolveSuggestionCoverUrl } from "../catalog/cover-url.js";
import { Badge } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import {
  type ContextMenuItemDef,
  copyTextToClipboard,
  useContextMenu,
} from "../components/ui/context-menu.js";
import { Reveal, StaggerItem, StaggerList } from "../components/ui/motion-primitives.js";
import { Separator } from "../components/ui/separator.js";
import { Skeleton } from "../components/ui/skeleton.js";
import { Tabs, TabsList, TabsTrigger } from "../components/ui/tabs.js";
import { BookPoster } from "../home/BookPoster.js";
import { InterestPicker } from "./InterestPicker.js";
import { isSafeHttpsUrl } from "./discover-api.js";

export interface DiscoverViewProps {
  readonly taxonomy: readonly DiscoveryInterest[];
  readonly selectedInterestIds: readonly string[];
  readonly suggestions?: readonly DiscoverySuggestion[];
  readonly catalogVersion?: string;
  readonly loading?: boolean;
  readonly saving?: boolean;
  readonly error?: string | null;
  readonly onToggleInterest?: (interestId: string, selected: boolean) => void;
  readonly onSaveInterests: (interestIds: string[]) => void;
  readonly onRefreshSuggestions?: () => void;
  readonly catalogSuggestions?: readonly CatalogBookDto[];
  readonly catalogSearchResults?: readonly CatalogBookDto[];
  readonly sourcesStatus?: readonly CatalogSourceStatus[];
  readonly loadingCatalog?: boolean;
  readonly loadingCatalogSearch?: boolean;
  readonly importingCatalogId?: string | null;
  readonly catalogError?: string | null;
  readonly onLoadCatalogSuggestions?: (filter: CatalogSuggestionsParams) => void;
  readonly onSearchCatalog?: (query: CatalogSearchParams) => void;
  readonly onAddCatalogBook?: (book: CatalogBookDto, preferredFormat?: BookFormat) => void;
}

type CatalogTab = "all" | "suggestions" | "search";

export function DiscoverView(props: DiscoverViewProps) {
  const {
    taxonomy,
    selectedInterestIds,
    suggestions = [],
    catalogVersion,
    loading = false,
    saving = false,
    error = null,
    onToggleInterest,
    onSaveInterests,
    onRefreshSuggestions,
    catalogSuggestions,
    catalogSearchResults,
    sourcesStatus = [],
    loadingCatalog = false,
    loadingCatalogSearch = false,
    importingCatalogId = null,
    catalogError = null,
    onLoadCatalogSuggestions,
    onSearchCatalog,
    onAddCatalogBook,
  } = props;

  const { openContextMenu } = useContextMenu();
  const [activeCatalogTab, setActiveCatalogTab] = useState<CatalogTab>("all");

  const hasCatalogSuggestions =
    onLoadCatalogSuggestions !== undefined || catalogSuggestions !== undefined;
  const hasCatalogSearch = onSearchCatalog !== undefined || catalogSearchResults !== undefined;
  const useCatalogMode = hasCatalogSuggestions || hasCatalogSearch;

  const showSuggestions = hasCatalogSuggestions && activeCatalogTab !== "search";
  const showSearch = hasCatalogSearch && activeCatalogTab !== "suggestions";

  return (
    <section
      aria-labelledby="discover-heading"
      className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 py-1.5 sm:gap-10 sm:py-4"
    >
      <Reveal className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2
            id="discover-heading"
            className="m-0 font-medium leading-[1.15] tracking-[-0.015em] text-[var(--foreground)]"
            style={{
              fontFamily: "var(--font-display)",
              fontSize: "clamp(2rem, 3.2vw, 2.5rem)",
            }}
          >
            Discover
          </h2>
          {catalogVersion && (
            <Badge variant="neutral" className="tabular-nums">
              Catalog version: {catalogVersion}
            </Badge>
          )}
        </div>
        <p className="m-0 max-w-[60ch] font-sans text-[0.9375rem] leading-[1.55] text-[var(--muted-foreground)]">
          Curated public-domain and open-access reading matched to your interests.
        </p>
      </Reveal>

      <Reveal delay={0.04}>
        <InterestPicker
          taxonomy={taxonomy}
          selectedInterestIds={selectedInterestIds}
          saving={saving}
          error={error}
          {...(onToggleInterest ? { onToggle: onToggleInterest } : {})}
          onSave={onSaveInterests}
        />
      </Reveal>

      {useCatalogMode ? (
        <div className="flex flex-col gap-6 sm:gap-8">
          {hasCatalogSuggestions && hasCatalogSearch && (
            <Tabs
              value={activeCatalogTab}
              onValueChange={(value) => setActiveCatalogTab(value as CatalogTab)}
            >
              <TabsList aria-label="Catalog view">
                <TabsTrigger value="all">All</TabsTrigger>
                <TabsTrigger value="suggestions">Suggestions</TabsTrigger>
                <TabsTrigger value="search">Search</TabsTrigger>
              </TabsList>
            </Tabs>
          )}

          {showSuggestions && (
            <CatalogSuggestions
              items={catalogSuggestions ?? []}
              sourcesStatus={sourcesStatus}
              loading={loadingCatalog}
              importingId={importingCatalogId}
              error={catalogError}
              onLoadSuggestions={onLoadCatalogSuggestions ?? (() => undefined)}
              onAddToLibrary={onAddCatalogBook ?? (() => undefined)}
            />
          )}

          {showSuggestions && showSearch && <Separator />}

          {showSearch && (
            <CatalogSearchPanel
              items={catalogSearchResults ?? []}
              sourcesStatus={sourcesStatus}
              loading={loadingCatalogSearch}
              importingId={importingCatalogId}
              error={catalogError}
              onSearch={onSearchCatalog ?? (() => undefined)}
              onAddToLibrary={onAddCatalogBook ?? (() => undefined)}
            />
          )}
        </div>
      ) : (
        <section
          aria-labelledby="suggestions-heading"
          className="flex flex-col gap-4 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:gap-5 sm:rounded-[20px] sm:p-8"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3
              id="suggestions-heading"
              className="m-0 text-[1.5rem] font-medium leading-[1.2] tracking-[-0.01em] text-[var(--foreground)]"
              style={{ fontFamily: "var(--font-serif)" }}
            >
              Suggestions
            </h3>
            {onRefreshSuggestions && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={loading}
                onClick={onRefreshSuggestions}
              >
                Refresh
              </Button>
            )}
          </div>

          {loading && suggestions.length === 0 ? (
            <div className="flex flex-col gap-3">
              <p className="sr-only">Loading suggestions...</p>
              <Skeleton className="h-[96px] w-full rounded-[14px]" />
              <Skeleton className="h-[96px] w-full rounded-[14px]" />
            </div>
          ) : suggestions.length === 0 ? (
            <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
              No suggestions found for the selected interests.
            </p>
          ) : (
            <StaggerList className="m-0 grid list-none grid-cols-1 gap-2 p-0 2xl:grid-cols-2">
              {suggestions.map((item) => {
                const safeUrl = isSafeHttpsUrl(item.sourceUrl) ? item.sourceUrl : undefined;
                const titleAndAuthor =
                  item.authors.length > 0
                    ? `${item.title} — ${item.authors.join(", ")}`
                    : item.title;
                const menuItems: ContextMenuItemDef[] = [];
                if (safeUrl) {
                  menuItems.push(
                    {
                      kind: "action",
                      id: `discover-open-${item.id}`,
                      label: "Open source link",
                      icon: <ExternalLink className="size-4" strokeWidth={1.75} />,
                      onSelect: () => {
                        if (typeof window !== "undefined") {
                          window.open(safeUrl, "_blank", "noopener,noreferrer");
                        }
                      },
                    },
                    {
                      kind: "action",
                      id: `discover-copy-url-${item.id}`,
                      label: "Copy link",
                      icon: <Copy className="size-4" strokeWidth={1.75} />,
                      onSelect: () => {
                        void copyTextToClipboard(safeUrl);
                      },
                    },
                  );
                }
                menuItems.push({
                  kind: "action",
                  id: `discover-copy-${item.id}`,
                  label: "Copy title & author",
                  icon: <Copy className="size-4" strokeWidth={1.75} />,
                  onSelect: () => {
                    void copyTextToClipboard(titleAndAuthor);
                  },
                });
                return (
                  <StaggerItem key={item.id} className="h-full">
                    <article
                      onContextMenu={(event) =>
                        openContextMenu(event, { items: menuItems, label: item.title })
                      }
                      className="flex h-full items-start gap-3 rounded-[14px] px-2.5 py-2.5 transition-colors duration-150 hover:bg-[var(--surface-hover)] sm:gap-5 sm:px-3.5 sm:py-3.5"
                    >
                      <div className="shrink-0 [&>.lector-book-poster]:h-[45px] [&>.lector-book-poster]:w-[32px] sm:[&>.lector-book-poster]:h-[56px] sm:[&>.lector-book-poster]:w-[40px]">
                        <BookPoster
                          title={item.title}
                          coverUrl={resolveSuggestionCoverUrl(item)}
                          size="md"
                        />
                      </div>
                      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                        <h4
                          data-selectable="true"
                          className="m-0 select-text text-[1.1875rem] font-medium leading-[1.25] tracking-[-0.005em] text-[var(--foreground)]"
                          style={{ fontFamily: "var(--font-serif)" }}
                        >
                          {item.title}
                        </h4>
                        <p
                          data-selectable="true"
                          className="m-0 select-text font-sans text-[0.875rem] text-[var(--muted-foreground)]"
                        >
                          {item.authors.join(", ")}
                        </p>
                        <p
                          data-selectable="true"
                          className="m-0 max-w-[65ch] select-text font-sans text-[0.875rem] leading-[1.55] text-[var(--foreground)]/85"
                        >
                          {item.summary}
                        </p>
                        <dl className="m-0 mt-1 flex flex-wrap items-center gap-2 font-sans text-[0.75rem]">
                          <dt className="sr-only">Format</dt>
                          <dd className="m-0">
                            <Badge variant="neutral" className="bg-[var(--background)] uppercase">
                              {item.format}
                            </Badge>
                          </dd>
                          <dt className="sr-only">Language</dt>
                          <dd className="m-0">
                            <Badge variant="neutral" className="bg-[var(--background)]">
                              {item.language}
                            </Badge>
                          </dd>
                        </dl>
                        {safeUrl && (
                          <p className="m-0 mt-1 font-sans text-[0.8125rem]">
                            <a
                              href={safeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[var(--ns-accent)] underline-offset-4 hover:underline pointer-coarse:py-2"
                            >
                              View public-domain source
                              <ArrowUpRight className="size-3.5" aria-hidden="true" />
                            </a>
                          </p>
                        )}
                      </div>
                    </article>
                  </StaggerItem>
                );
              })}
            </StaggerList>
          )}
        </section>
      )}
    </section>
  );
}
