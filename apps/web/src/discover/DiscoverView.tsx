import type {
  BookFormat,
  CatalogBookDto,
  CatalogSourceStatus,
  DiscoveryInterest,
  DiscoverySuggestion,
} from "@lector/contracts";
import { CatalogSearchPanel } from "../catalog/CatalogSearchPanel.js";
import { CatalogSuggestions } from "../catalog/CatalogSuggestions.js";
import type { CatalogSearchParams, CatalogSuggestionsParams } from "../catalog/catalog-api.js";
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

  const useCatalogMode =
    onLoadCatalogSuggestions !== undefined ||
    onSearchCatalog !== undefined ||
    catalogSuggestions !== undefined ||
    catalogSearchResults !== undefined;

  return (
    <section aria-labelledby="discover-heading">
      <header>
        <h2 id="discover-heading">Discover</h2>
        <p>Curated public-domain and open-access reading matched to your interests.</p>
        {catalogVersion && <p>Catalog version: {catalogVersion}</p>}
      </header>

      <InterestPicker
        taxonomy={taxonomy}
        selectedInterestIds={selectedInterestIds}
        saving={saving}
        error={error}
        {...(onToggleInterest ? { onToggle: onToggleInterest } : {})}
        onSave={onSaveInterests}
      />

      {useCatalogMode ? (
        <>
          {(onLoadCatalogSuggestions !== undefined || catalogSuggestions !== undefined) && (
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
          {(onSearchCatalog !== undefined || catalogSearchResults !== undefined) && (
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
        </>
      ) : (
        <section aria-labelledby="suggestions-heading">
          <div>
            <h3 id="suggestions-heading">Suggestions</h3>
            {onRefreshSuggestions && (
              <button type="button" disabled={loading} onClick={onRefreshSuggestions}>
                Refresh
              </button>
            )}
          </div>

          {loading ? (
            <p>Loading suggestions...</p>
          ) : suggestions.length === 0 ? (
            <p>No suggestions found for the selected interests.</p>
          ) : (
            <ul>
              {suggestions.map((item) => {
                const safeUrl = isSafeHttpsUrl(item.sourceUrl) ? item.sourceUrl : undefined;
                return (
                  <li key={item.id}>
                    <article>
                      <h4>{item.title}</h4>
                      <p>{item.authors.join(", ")}</p>
                      <p>{item.summary}</p>
                      <dl>
                        <dt>Format</dt>
                        <dd>{item.format}</dd>
                        <dt>Language</dt>
                        <dd>{item.language}</dd>
                      </dl>
                      {safeUrl && (
                        <p>
                          <a href={safeUrl} target="_blank" rel="noopener noreferrer">
                            View public-domain source
                          </a>
                        </p>
                      )}
                    </article>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </section>
  );
}
