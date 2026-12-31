import type {
  BookFormat,
  CatalogBookDto,
  CatalogSourceStatus,
  DiscoveryInterest,
  DiscoverySuggestion,
} from "@lector/contracts";
import { useState } from "react";
import { CatalogSearchPanel } from "../catalog/CatalogSearchPanel.js";
import { CatalogSuggestions } from "../catalog/CatalogSuggestions.js";
import type { CatalogSearchParams, CatalogSuggestionsParams } from "../catalog/catalog-api.js";
import { Button } from "../components/ui/button.js";
import { Reveal, StaggerItem, StaggerList } from "../components/ui/motion-primitives.js";
import { Separator } from "../components/ui/separator.js";
import { Skeleton } from "../components/ui/skeleton.js";
import { Tabs, TabsList, TabsTrigger } from "../components/ui/tabs.js";
import { SuggestionBookCard } from "../home/SuggestionBookCard.js";
import { InterestPicker } from "./InterestPicker.js";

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
  readonly hasSearchedCatalog?: boolean;
  readonly importingCatalogId?: string | null;
  readonly catalogError?: string | null;
  readonly catalogSuggestionsError?: string | null;
  readonly catalogSearchError?: string | null;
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
    hasSearchedCatalog,
    importingCatalogId = null,
    catalogError = null,
    catalogSuggestionsError,
    catalogSearchError,
    onLoadCatalogSuggestions,
    onSearchCatalog,
    onAddCatalogBook,
  } = props;

  const [activeCatalogTab, setActiveCatalogTab] = useState<CatalogTab>("all");

  const hasCatalogSuggestions =
    onLoadCatalogSuggestions !== undefined || catalogSuggestions !== undefined;
  const hasCatalogSearch = onSearchCatalog !== undefined || catalogSearchResults !== undefined;
  const useCatalogMode = hasCatalogSuggestions || hasCatalogSearch;

  const showSuggestions = hasCatalogSuggestions && activeCatalogTab !== "search";
  const showSearch = hasCatalogSearch && activeCatalogTab !== "suggestions";
  const resolvedSuggestionsError =
    catalogSuggestionsError !== undefined ? catalogSuggestionsError : catalogError;
  const resolvedSearchError = catalogSearchError !== undefined ? catalogSearchError : catalogError;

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
        </div>
        <p className="m-0 max-w-[60ch] font-sans text-[0.9375rem] leading-[1.55] text-[var(--muted-foreground)]">
          Free public-domain and open-access books matched to your interests.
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
              error={resolvedSuggestionsError}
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
              {...(hasSearchedCatalog !== undefined ? { hasSearched: hasSearchedCatalog } : {})}
              importingId={importingCatalogId}
              error={resolvedSearchError}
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
              No suggestions match your selected interests yet. Try picking a few more topics.
            </p>
          ) : (
            <StaggerList className="m-0 grid list-none grid-cols-1 gap-2 p-0 2xl:grid-cols-2">
              {suggestions.map((item) => (
                <StaggerItem key={item.id} className="h-full">
                  <SuggestionBookCard item={item} variant="detailed" idPrefix="discover" />
                </StaggerItem>
              ))}
            </StaggerList>
          )}
        </section>
      )}
    </section>
  );
}
