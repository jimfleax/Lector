import {
  type DiscoveryInterest,
  type DiscoverySuggestion,
  type PublicId,
  rankDiscoverySuggestions,
  resolvePrivacySettings,
} from "@lector/domain";
import type { DiscoveryCatalogPort } from "./discovery-ports.js";
import { NotFoundError, ValidationError } from "./errors.js";
import type { Clock, UserRepository } from "./ports.js";

export interface DiscoveryDeps {
  readonly users: UserRepository;
  readonly catalog: DiscoveryCatalogPort;
}

export interface UpdateUserInterestsDeps extends DiscoveryDeps {
  readonly clock: Clock;
}

export interface UserInterestsResult {
  readonly interests: readonly string[];
  readonly availableInterests: readonly DiscoveryInterest[];
  readonly catalogVersion: string;
}

export interface DiscoverySuggestionsOptions {
  readonly limit?: number | undefined;
}

export interface DiscoverySuggestionsResult {
  readonly suggestions: readonly DiscoverySuggestion[];
  readonly personalized: boolean;
  readonly catalogVersion: string;
  readonly updatedAt: string;
}

export async function getUserInterests(
  deps: DiscoveryDeps,
  ownerId: PublicId,
): Promise<UserInterestsResult> {
  const [user, catalog] = await Promise.all([
    deps.users.findByPublicId(ownerId),
    deps.catalog.getCatalog(),
  ]);
  if (user === null) {
    throw new NotFoundError("We couldn't find your account.");
  }
  return {
    interests: user.interests,
    availableInterests: catalog.interests,
    catalogVersion: catalog.version,
  };
}

export async function updateUserInterests(
  deps: UpdateUserInterestsDeps,
  ownerId: PublicId,
  interests: readonly string[],
): Promise<UserInterestsResult> {
  const [user, catalog] = await Promise.all([
    deps.users.findByPublicId(ownerId),
    deps.catalog.getCatalog(),
  ]);
  if (user === null) {
    throw new NotFoundError("We couldn't find your account.");
  }

  const validIds = new Set(catalog.interests.map((item) => item.id));
  const seen = new Set<string>();
  const deduped: string[] = [];

  for (const rawId of interests) {
    if (typeof rawId !== "string") {
      throw new ValidationError("Please choose valid reading interests.");
    }
    const id = rawId.trim();
    if (id.length === 0 || !validIds.has(id)) {
      throw new ValidationError("One of your selected reading interests isn't recognized.");
    }
    if (!seen.has(id)) {
      seen.add(id);
      deduped.push(id);
    }
  }

  const updated = await deps.users.update(ownerId, {
    interests: deduped,
    updatedAt: deps.clock.now(),
  });
  if (updated === null) {
    throw new NotFoundError("We couldn't find your account.");
  }

  return {
    interests: updated.interests,
    availableInterests: catalog.interests,
    catalogVersion: catalog.version,
  };
}

export async function getDiscoverySuggestions(
  deps: DiscoveryDeps,
  ownerId: PublicId,
  options?: DiscoverySuggestionsOptions,
): Promise<DiscoverySuggestionsResult> {
  const [user, catalog] = await Promise.all([
    deps.users.findByPublicId(ownerId),
    deps.catalog.getCatalog(),
  ]);
  if (user === null) {
    throw new NotFoundError("We couldn't find your account.");
  }

  const personalized = resolvePrivacySettings(user.preferences.privacy).personalizedHome;
  const suggestions = rankDiscoverySuggestions(
    catalog,
    personalized ? user.interests : [],
    options?.limit,
  );

  return {
    suggestions,
    personalized,
    catalogVersion: catalog.version,
    updatedAt: catalog.updatedAt,
  };
}
