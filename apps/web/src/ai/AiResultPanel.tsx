import type { AiResponseData } from "@lector/contracts";

export interface AiResultPanelProps {
  readonly result: AiResponseData;
  readonly onSaveToVocabulary?: (result: AiResponseData) => void;
  readonly onClose: () => void;
}

function getCacheBadgeLabel(result: AiResponseData): string {
  if (result.cacheTier === "client_idb") {
    return "local cache";
  }
  if (result.cacheTier === "server_shared") {
    return "shared cache";
  }
  if (result.cacheTier === "server_private") {
    return "private cache";
  }
  if (result.cacheHit) {
    return result.cacheScope === "shared_public" ? "shared cache" : "private cache";
  }
  return "live";
}

export function AiResultPanel(props: AiResultPanelProps) {
  const { result, onSaveToVocabulary, onClose } = props;
  const cacheLabel = getCacheBadgeLabel(result);

  return (
    <section aria-label="AI result">
      <header>
        <h3>AI result: {result.task}</h3>
        <span>{cacheLabel}</span>
      </header>

      <pre>{result.outputText}</pre>

      <footer>
        <span>
          {result.providerSlug} / {result.modelId}
        </span>
        {result.remainingDailyForTask !== undefined && (
          <span>Remaining today: {result.remainingDailyForTask}</span>
        )}
        <div>
          {onSaveToVocabulary && (
            <button type="button" onClick={() => onSaveToVocabulary(result)}>
              Save to vocabulary
            </button>
          )}
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </footer>
    </section>
  );
}
