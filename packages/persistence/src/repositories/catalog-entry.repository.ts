import type {
  BookRecord,
  CatalogAsset,
  CatalogEntry,
  CatalogFilter,
  LibraryBookMatchCandidate,
} from "@lector/domain";
import {
  BookModel,
  CatalogEntryModel,
  type BookDoc,
  type CatalogAssetDoc,
  type CatalogEntryDoc,
} from "../models/index.js";
import { toBookRecord } from "./library-mappers.js";

function toCatalogAsset(doc: CatalogAssetDoc): CatalogAsset {
  const asset: {
    assetId: string;
    format: CatalogAsset["format"];
    mimeType: string;
    downloadUrl?: string;
    estimatedSizeBytes?: number;
    deliveryMode: CatalogAsset["deliveryMode"];
    directCorsAllowed: boolean;
    requiresGeneration: boolean;
    licenseLabel: string;
    verifiedAt: string;
  } = {
    assetId: doc.assetId,
    format: doc.format,
    mimeType: doc.mimeType,
    deliveryMode: doc.deliveryMode,
    directCorsAllowed: doc.directCorsAllowed,
    requiresGeneration: doc.requiresGeneration,
    licenseLabel: doc.licenseLabel,
    verifiedAt: doc.verifiedAt,
  };
  if (doc.downloadUrl !== undefined) {
    asset.downloadUrl = doc.downloadUrl;
  }
  if (doc.estimatedSizeBytes !== undefined) {
    asset.estimatedSizeBytes = doc.estimatedSizeBytes;
  }
  return asset;
}

export function toCatalogEntry(
  doc: Omit<CatalogEntryDoc, "_id"> & { _id?: unknown; __v?: unknown },
): CatalogEntry {
  const entry: {
    catalogId: string;
    source: CatalogEntry["source"];
    externalId: string;
    title: string;
    normalizedTitle: string;
    authors: readonly string[];
    languages: readonly string[];
    subjects: readonly string[];
    description?: string;
    publicationYear?: number;
    coverUrl?: string;
    licenseStatus: CatalogEntry["licenseStatus"];
    attributionUrl: string;
    attributionNotice?: string;
    assets: readonly CatalogAsset[];
    dedupeKey: string;
    popularityScore?: number;
    seedVersion?: string;
    verifiedAt: string;
    expiresAt?: string | null;
  } = {
    catalogId: doc.catalogId,
    source: doc.source,
    externalId: doc.externalId,
    title: doc.title,
    normalizedTitle: doc.normalizedTitle,
    authors: [...doc.authors],
    languages: [...doc.languages],
    subjects: [...doc.subjects],
    licenseStatus: doc.licenseStatus,
    attributionUrl: doc.attributionUrl,
    assets: doc.assets.map(toCatalogAsset),
    dedupeKey: doc.dedupeKey,
    verifiedAt: doc.verifiedAt,
  };
  if (doc.description !== undefined) {
    entry.description = doc.description;
  }
  if (doc.publicationYear !== undefined) {
    entry.publicationYear = doc.publicationYear;
  }
  if (doc.coverUrl !== undefined) {
    entry.coverUrl = doc.coverUrl;
  }
  if (doc.attributionNotice !== undefined) {
    entry.attributionNotice = doc.attributionNotice;
  }
  if (doc.popularityScore !== undefined) {
    entry.popularityScore = doc.popularityScore;
  }
  if (doc.seedVersion !== undefined) {
    entry.seedVersion = doc.seedVersion;
  }
  if (doc.expiresAt instanceof Date) {
    entry.expiresAt = doc.expiresAt.toISOString();
  } else if (doc.expiresAt === null) {
    entry.expiresAt = null;
  }
  return entry;
}

const DEFAULT_SUGGESTIONS_LIMIT = 20;
const MAX_SUGGESTIONS_LIMIT = 100;
const DEFAULT_OWNED_CATALOG_IDS_LIMIT = 5000;
const MAX_OWNED_CATALOG_IDS_LIMIT = 10000;
const DEFAULT_OWNED_BOOKS_MATCHING_LIMIT = 5000;
const MAX_OWNED_BOOKS_MATCHING_LIMIT = 10000;

function normalizeBoundedLimit(
  limit: number | undefined,
  defaultLimit: number,
  maxLimit: number,
): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return defaultLimit;
  }
  return Math.min(Math.max(Math.trunc(limit), 1), maxLimit);
}

function activeExpiryFilter(now: Date): Record<string, unknown> {
  return {
    $or: [{ expiresAt: null }, { expiresAt: { $exists: false } }, { expiresAt: { $gt: now } }],
  };
}

export class MongoCatalogEntryRepository {
  async querySuggestions(filter: CatalogFilter, now: Date): Promise<CatalogEntry[]> {
    const clauses: Record<string, unknown>[] = [activeExpiryFilter(now)];

    if (filter.languages && filter.languages.length > 0) {
      clauses.push({ languages: { $in: [...filter.languages] } });
    }
    if (filter.topics && filter.topics.length > 0) {
      clauses.push({ subjects: { $in: [...filter.topics] } });
    }
    if (filter.formats && filter.formats.length > 0) {
      clauses.push({ "assets.format": { $in: [...filter.formats] } });
    }
    if (filter.sources && filter.sources.length > 0) {
      clauses.push({ source: { $in: [...filter.sources] } });
    }
    if (filter.publicDomainOnly === true) {
      clauses.push({ licenseStatus: "public_domain" });
    }
    if (filter.authorYearStart !== undefined || filter.authorYearEnd !== undefined) {
      const yearFilter: Record<string, number> = {};
      if (filter.authorYearStart !== undefined) {
        yearFilter.$gte = filter.authorYearStart;
      }
      if (filter.authorYearEnd !== undefined) {
        yearFilter.$lte = filter.authorYearEnd;
      }
      clauses.push({ publicationYear: yearFilter });
    }

    const query =
      clauses.length === 1 ? (clauses[0] as Record<string, unknown>) : { $and: clauses };

    let sortSpec: Record<string, 1 | -1>;
    if (filter.sort === "newest") {
      sortSpec = { publicationYear: -1, popularityScore: -1, catalogId: 1 };
    } else {
      sortSpec = { popularityScore: -1, catalogId: 1 };
    }

    const limit =
      filter.limit !== undefined && Number.isFinite(filter.limit) && filter.limit > 0
        ? Math.min(Math.floor(filter.limit), MAX_SUGGESTIONS_LIMIT)
        : DEFAULT_SUGGESTIONS_LIMIT;

    const docs = await CatalogEntryModel.find(query)
      .sort(sortSpec)
      .limit(limit)
      .lean<CatalogEntryDoc[]>()
      .exec();

    return docs.map(toCatalogEntry);
  }

  async findByCatalogId(catalogId: string, now: Date): Promise<CatalogEntry | null> {
    const doc = await CatalogEntryModel.findOne({
      $and: [{ catalogId }, activeExpiryFilter(now)],
    })
      .lean<CatalogEntryDoc>()
      .exec();
    return doc === null ? null : toCatalogEntry(doc);
  }

  async upsertMany(entries: readonly CatalogEntry[]): Promise<number> {
    if (entries.length === 0) {
      return 0;
    }

    const ops = entries.map((entry) => {
      const setFields: Record<string, unknown> = {
        catalogId: entry.catalogId,
        source: entry.source,
        externalId: entry.externalId,
        title: entry.title,
        normalizedTitle: entry.normalizedTitle,
        authors: [...entry.authors],
        languages: [...entry.languages],
        subjects: [...entry.subjects],
        licenseStatus: entry.licenseStatus,
        attributionUrl: entry.attributionUrl,
        assets: entry.assets.map((asset) => ({
          assetId: asset.assetId,
          format: asset.format,
          mimeType: asset.mimeType,
          ...(asset.downloadUrl !== undefined ? { downloadUrl: asset.downloadUrl } : {}),
          ...(asset.estimatedSizeBytes !== undefined
            ? { estimatedSizeBytes: asset.estimatedSizeBytes }
            : {}),
          deliveryMode: asset.deliveryMode,
          directCorsAllowed: asset.directCorsAllowed,
          requiresGeneration: asset.requiresGeneration,
          licenseLabel: asset.licenseLabel,
          verifiedAt: asset.verifiedAt,
        })),
        dedupeKey: entry.dedupeKey,
        verifiedAt: entry.verifiedAt,
        expiresAt:
          entry.expiresAt === undefined || entry.expiresAt === null
            ? null
            : new Date(entry.expiresAt),
      };

      const unsetFields: Record<string, 1> = {};
      if (entry.description !== undefined) {
        setFields.description = entry.description;
      } else {
        unsetFields.description = 1;
      }
      if (entry.publicationYear !== undefined) {
        setFields.publicationYear = entry.publicationYear;
      } else {
        unsetFields.publicationYear = 1;
      }
      if (entry.coverUrl !== undefined) {
        setFields.coverUrl = entry.coverUrl;
      } else {
        unsetFields.coverUrl = 1;
      }
      if (entry.attributionNotice !== undefined) {
        setFields.attributionNotice = entry.attributionNotice;
      } else {
        unsetFields.attributionNotice = 1;
      }
      if (entry.popularityScore !== undefined) {
        setFields.popularityScore = entry.popularityScore;
      } else {
        unsetFields.popularityScore = 1;
      }
      if (entry.seedVersion !== undefined) {
        setFields.seedVersion = entry.seedVersion;
      } else {
        unsetFields.seedVersion = 1;
      }

      const update: Record<string, unknown> = { $set: setFields };
      if (Object.keys(unsetFields).length > 0) {
        update.$unset = unsetFields;
      }

      return {
        updateOne: {
          filter: { source: entry.source, externalId: entry.externalId },
          update,
          upsert: true,
        },
      };
    });

    const result = await CatalogEntryModel.bulkWrite(ops, { ordered: false });
    return (result.upsertedCount ?? 0) + (result.modifiedCount ?? 0) + (result.matchedCount ?? 0);
  }

  async listByCatalogIds(ids: readonly string[]): Promise<CatalogEntry[]> {
    if (ids.length === 0) {
      return [];
    }
    const docs = await CatalogEntryModel.find({ catalogId: { $in: [...ids] } })
      .lean<CatalogEntryDoc[]>()
      .exec();
    return docs.map(toCatalogEntry);
  }
}

const NOT_DELETED_FILTER = {
  $or: [{ deletedAt: null }, { deletedAt: { $exists: false } }],
};

export async function findBookByOwnerAndCatalogId(
  ownerId: string,
  catalogId: string,
): Promise<BookRecord | null> {
  const doc = await BookModel.findOne({
    ownerId,
    "catalogProvenance.catalogId": catalogId,
    ...NOT_DELETED_FILTER,
  })
    .lean<BookDoc>()
    .exec();
  return doc === null ? null : toBookRecord(doc);
}

export async function listOwnedCatalogIds(
  ownerId: string,
  catalogIds?: readonly string[],
  limit?: number,
): Promise<string[]> {
  const filter: Record<string, unknown> = {
    ownerId,
    ...NOT_DELETED_FILTER,
  };
  if (catalogIds !== undefined) {
    if (catalogIds.length === 0) {
      return [];
    }
    filter["catalogProvenance.catalogId"] = { $in: [...catalogIds] };
  } else {
    filter["catalogProvenance.catalogId"] = { $type: "string" };
  }

  const docs = await BookModel.find(filter, { "catalogProvenance.catalogId": 1 })
    .limit(
      normalizeBoundedLimit(limit, DEFAULT_OWNED_CATALOG_IDS_LIMIT, MAX_OWNED_CATALOG_IDS_LIMIT),
    )
    .lean<Array<{ catalogProvenance?: { catalogId?: string } }>>()
    .exec();

  const ids = new Set<string>();
  for (const doc of docs) {
    const id = doc.catalogProvenance?.catalogId;
    if (typeof id === "string" && id.length > 0) {
      ids.add(id);
    }
  }
  return [...ids];
}

export async function listOwnedBooksForMatching(
  ownerId: string,
  limit?: number,
): Promise<LibraryBookMatchCandidate[]> {
  const docs = await BookModel.find(
    {
      ownerId,
      ...NOT_DELETED_FILTER,
    },
    {
      publicId: 1,
      title: 1,
      authors: 1,
      language: 1,
      deletedAt: 1,
      catalogProvenance: 1,
    },
  )
    .limit(
      normalizeBoundedLimit(
        limit,
        DEFAULT_OWNED_BOOKS_MATCHING_LIMIT,
        MAX_OWNED_BOOKS_MATCHING_LIMIT,
      ),
    )
    .lean<
      Array<{
        publicId: string;
        title: string;
        authors?: readonly string[];
        language?: string;
        deletedAt?: Date | null;
        catalogProvenance?: {
          catalogId: string;
          source?: string;
          externalId?: string;
        };
      }>
    >()
    .exec();

  return docs.map((doc) => {
    const candidate: {
      publicId: string;
      title: string;
      authors: readonly string[];
      language?: string;
      deletedAt?: Date | null;
      catalogProvenance?: {
        catalogId: string;
        source?: string;
        externalId?: string;
      };
    } = {
      publicId: doc.publicId,
      title: doc.title,
      authors: Array.isArray(doc.authors) ? [...doc.authors] : [],
    };
    if (doc.language !== undefined) {
      candidate.language = doc.language;
    }
    if (doc.deletedAt !== undefined) {
      candidate.deletedAt = doc.deletedAt;
    }
    if (doc.catalogProvenance?.catalogId) {
      candidate.catalogProvenance = {
        catalogId: doc.catalogProvenance.catalogId,
        ...(doc.catalogProvenance.source !== undefined
          ? { source: doc.catalogProvenance.source }
          : {}),
        ...(doc.catalogProvenance.externalId !== undefined
          ? { externalId: doc.catalogProvenance.externalId }
          : {}),
      };
    }
    return candidate;
  });
}
