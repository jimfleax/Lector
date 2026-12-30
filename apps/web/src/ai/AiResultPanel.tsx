import type { AiResponseData } from "@lector/contracts";
import { BookmarkPlus, Copy, X } from "lucide-react";
import { Badge } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import {
  type ContextMenuItemDef,
  copyTextToClipboard,
  shouldAllowNativeContextMenu,
  useContextMenu,
} from "../components/ui/context-menu.js";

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

function getCacheBadgeVariant(result: AiResponseData): "accent" | "neutral" | "success" {
  if (result.cacheTier === "client_idb") {
    return "accent";
  }
  if (result.cacheTier === "server_shared" || result.cacheTier === "server_private") {
    return "neutral";
  }
  if (result.cacheHit) {
    return "neutral";
  }
  return "success";
}

export function AiResultPanel(props: AiResultPanelProps) {
  const { result, onSaveToVocabulary, onClose } = props;
  const { openContextMenu } = useContextMenu();
  const cacheLabel = getCacheBadgeLabel(result);
  const cacheVariant = getCacheBadgeVariant(result);

  const handleContextMenu = (event: React.MouseEvent<HTMLElement>) => {
    if (shouldAllowNativeContextMenu(event.target)) {
      return;
    }
    const items: ContextMenuItemDef[] = [
      {
        kind: "action",
        id: "ai-copy-output",
        label: "Copy output",
        icon: <Copy className="size-4" strokeWidth={1.9} />,
        onSelect: () => {
          void copyTextToClipboard(result.outputText);
        },
      },
      ...(onSaveToVocabulary
        ? [
            {
              kind: "action" as const,
              id: "ai-save-vocabulary",
              label: "Save to vocabulary",
              icon: <BookmarkPlus className="size-4" strokeWidth={1.9} />,
              onSelect: () => onSaveToVocabulary(result),
            },
          ]
        : []),
      {
        kind: "action",
        id: "ai-close",
        label: "Close",
        icon: <X className="size-4" strokeWidth={1.9} />,
        onSelect: onClose,
      },
    ];
    openContextMenu(event, { items, label: "AI result" });
  };

  return (
    <section
      aria-label="AI result"
      onContextMenu={handleContextMenu}
      className="flex flex-col gap-2.5 rounded-[16px] bg-[var(--surface-soft)] p-3.5 sm:gap-3 sm:rounded-[18px] sm:p-5"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="m-0 font-[var(--font-display)] text-[1.2rem] font-medium capitalize text-[var(--foreground)]">
          AI result: {result.task}
        </h3>
        <Badge variant={cacheVariant}>{cacheLabel}</Badge>
      </header>

      <pre
        data-selectable="true"
        className="m-0 select-text whitespace-pre-wrap break-words rounded-[12px] bg-[var(--background)]/80 p-3 font-sans text-[0.875rem] leading-relaxed text-[var(--foreground)] sm:p-3.5"
      >
        {result.outputText}
      </pre>

      <footer className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-sans text-[0.75rem] tabular-nums text-[var(--muted-foreground)]">
          <span>
            {result.providerSlug} / {result.modelId}
          </span>
          {result.remainingDailyForTask !== undefined && (
            <span>Remaining today: {result.remainingDailyForTask}</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {onSaveToVocabulary && (
            <Button variant="secondary" size="sm" onClick={() => onSaveToVocabulary(result)}>
              Save to vocabulary
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </footer>
    </section>
  );
}
