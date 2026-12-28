import type { DiscoveryInterest, DiscoverySuggestion } from "@lector/contracts";
import { InterestPicker } from "./InterestPicker.js";
import { isSafeHttpsUrl } from "./discover-api.js";

export interface DiscoverViewProps {
  readonly taxonomy: readonly DiscoveryInterest[];
  readonly selectedInterestIds: readonly string[];
  readonly suggestions: readonly DiscoverySuggestion[];
  readonly catalogVersion?: string;
  readonly loading?: boolean;
  readonly saving?: boolean;
  readonly error?: string | null;
  readonly onToggleInterest?: (interestId: string, selected: boolean) => void;
  readonly onSaveInterests: (interestIds: string[]) => void;
  readonly onRefreshSuggestions?: () => void;
}

export function DiscoverView(props: DiscoverViewProps) {
  const {
    taxonomy,
    selectedInterestIds,
    suggestions,
    catalogVersion,
    loading = false,
    saving = false,
    error = null,
    onToggleInterest,
    onSaveInterests,
    onRefreshSuggestions,
  } = props;

  return (
    <section aria-labelledby="discover-heading">
      <header>
        <h2 id="discover-heading">Discover</h2>
        <p>Curated public-domain reading suggestions matched to your interests.</p>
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
    </section>
  );
}
