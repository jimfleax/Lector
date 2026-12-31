import type { BookFormat, CatalogBookDto, CatalogSourceStatus } from "@lector/contracts";
import { StaggerItem, StaggerList } from "../components/ui/motion-primitives.js";
import { Skeleton } from "../components/ui/skeleton.js";
import { cn } from "../lib/utils.js";
import { CatalogBookCard } from "./CatalogBookCard.js";
import { formatCatalogSourcesStatus } from "./useCatalog.js";

export interface CatalogResultsSectionProps {
  readonly items: readonly CatalogBookDto[];
  readonly sourcesStatus: readonly CatalogSourceStatus[];
  readonly loading: boolean;
  readonly loadingLabel: string;
  readonly importingId?: string | null;
  readonly error: string | null;
  readonly emptyMessage: string;
  readonly onAddToLibrary: (book: CatalogBookDto, preferredFormat?: BookFormat) => void;
}

export function CatalogResultsSection({
  items,
  sourcesStatus,
  loading,
  loadingLabel,
  importingId = null,
  error,
  emptyMessage,
  onAddToLibrary,
}: CatalogResultsSectionProps) {
  const statusBanner = formatCatalogSourcesStatus(sourcesStatus);

  return (
    <>
      {statusBanner ? (
        <p
          role="status"
          className="m-0 rounded-[12px] bg-[var(--warning-soft)] px-3.5 py-2.5 font-sans text-[0.8125rem] text-[var(--warning)]"
        >
          {statusBanner}
        </p>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="m-0 rounded-[12px] bg-[var(--destructive-soft)] px-3.5 py-2.5 font-sans text-[0.8125rem] text-[var(--destructive)]"
        >
          {error}
        </p>
      ) : null}

      {loading && items.length === 0 ? (
        <div className="flex flex-col gap-3" aria-busy="true">
          <p className="sr-only">{loadingLabel}</p>
          <Skeleton className="h-[104px] w-full rounded-[14px]" />
          <Skeleton className="h-[104px] w-full rounded-[14px]" />
        </div>
      ) : null}

      {!loading && !error && items.length === 0 ? (
        <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
          {emptyMessage}
        </p>
      ) : null}

      {items.length > 0 ? (
        <div
          aria-busy={loading || undefined}
          className={cn(loading && "opacity-70 transition-opacity")}
        >
          <StaggerList className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            {items.map((book) => (
              <StaggerItem key={book.catalogId} className="h-full">
                <CatalogBookCard
                  book={book}
                  importing={importingId === book.catalogId}
                  onAddToLibrary={onAddToLibrary}
                />
              </StaggerItem>
            ))}
          </StaggerList>
        </div>
      ) : null}
    </>
  );
}
