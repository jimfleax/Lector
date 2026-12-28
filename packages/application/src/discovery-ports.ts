import type { DiscoveryCatalog } from "@lector/domain";

/**
 * Port providing access to the curated, versioned discovery catalog.
 * Pure interface — zero infrastructure imports.
 */
export interface DiscoveryCatalogPort {
  getCatalog(): DiscoveryCatalog | Promise<DiscoveryCatalog>;
}
