import { type ReactNode, createContext, useContext, useMemo } from "react";
import { type ActivityApiClient, createActivityApiClient } from "../activity/api.js";
import { type AiApiClient, createAiApiClient } from "../ai/api.js";
import { type AnnotationsApiClient, createAnnotationsApiClient } from "../annotations/api.js";
import { type AuthApiClient, createAuthApiClient } from "../auth/api-client.js";
import { type CatalogApiClient, createCatalogApiClient } from "../catalog/catalog-api.js";
import { type DiscoverApiClient, createDiscoverApiClient } from "../discover/discover-api.js";
import { type DriveApiClient, createDriveApiClient } from "../drive/api.js";
import { type DrivePickerLoader, createDrivePickerLoader } from "../drive/picker-loader.js";
import { getWebEnv } from "../env.js";
import { type LibraryApiClient, createLibraryApiClient } from "../library/api.js";
import { type ReviewsApiClient, createReviewsApiClient } from "../reviews/reviews-api.js";
import { type SettingsApiClient, createSettingsApiClient } from "../settings/settings-api.js";
import { type SyncApiClient, createSyncApiClient } from "../sync/api.js";
import { type VocabularyApiClient, createVocabularyApiClient } from "../vocabulary/api.js";

export interface AppServices {
  readonly authApi: AuthApiClient;
  readonly libraryApi: LibraryApiClient;
  readonly annotationsApi: AnnotationsApiClient;
  readonly vocabularyApi: VocabularyApiClient;
  readonly activityApi: ActivityApiClient;
  readonly syncApi: SyncApiClient;
  readonly driveApi: DriveApiClient;
  readonly aiApi: AiApiClient;
  readonly discoverApi: DiscoverApiClient;
  readonly catalogApi: CatalogApiClient;
  readonly reviewsApi: ReviewsApiClient;
  readonly settingsApi: SettingsApiClient;
  readonly drivePickerLoader: DrivePickerLoader;
}

const AppServicesContext = createContext<AppServices | null>(null);

export interface AppServicesProviderProps {
  readonly children: ReactNode;
  readonly apiBaseUrl?: string | undefined;
  readonly googlePickerApiKey?: string | undefined;
  readonly onUnauthorized?: ((error: Error) => void) | undefined;
  readonly overrides?: Partial<AppServices> | undefined;
}

/**
 * Single instantiation site for Lector's 12 API clients and Drive Picker loader.
 * Eliminates duplicate `useMemo` client factories across `App` and `AppWorkspace`
 * and wires a centralized `401` handler through the shared HTTP transport.
 */
export function AppServicesProvider({
  children,
  apiBaseUrl,
  googlePickerApiKey,
  onUnauthorized,
  overrides,
}: AppServicesProviderProps) {
  const env = getWebEnv();
  const baseUrl = apiBaseUrl ?? env.apiBaseUrl;
  const pickerKey = googlePickerApiKey ?? env.googlePickerApiKey;

  const {
    authApi: authApiOverride,
    libraryApi: libraryApiOverride,
    annotationsApi: annotationsApiOverride,
    vocabularyApi: vocabularyApiOverride,
    activityApi: activityApiOverride,
    syncApi: syncApiOverride,
    driveApi: driveApiOverride,
    aiApi: aiApiOverride,
    discoverApi: discoverApiOverride,
    catalogApi: catalogApiOverride,
    reviewsApi: reviewsApiOverride,
    settingsApi: settingsApiOverride,
    drivePickerLoader: drivePickerLoaderOverride,
  } = overrides ?? {};

  const services = useMemo<AppServices>(() => {
    const shared = onUnauthorized !== undefined ? { baseUrl, onUnauthorized } : { baseUrl };
    return {
      authApi: authApiOverride ?? createAuthApiClient({ baseUrl }),
      libraryApi: libraryApiOverride ?? createLibraryApiClient(shared),
      annotationsApi: annotationsApiOverride ?? createAnnotationsApiClient(shared),
      vocabularyApi: vocabularyApiOverride ?? createVocabularyApiClient(shared),
      activityApi: activityApiOverride ?? createActivityApiClient(shared),
      syncApi: syncApiOverride ?? createSyncApiClient(shared),
      driveApi: driveApiOverride ?? createDriveApiClient(shared),
      aiApi: aiApiOverride ?? createAiApiClient(shared),
      discoverApi: discoverApiOverride ?? createDiscoverApiClient(shared),
      catalogApi: catalogApiOverride ?? createCatalogApiClient(shared),
      reviewsApi: reviewsApiOverride ?? createReviewsApiClient(shared),
      settingsApi: settingsApiOverride ?? createSettingsApiClient(shared),
      drivePickerLoader:
        drivePickerLoaderOverride ?? createDrivePickerLoader({ apiKey: pickerKey }),
    };
  }, [
    activityApiOverride,
    aiApiOverride,
    annotationsApiOverride,
    authApiOverride,
    baseUrl,
    catalogApiOverride,
    discoverApiOverride,
    driveApiOverride,
    drivePickerLoaderOverride,
    libraryApiOverride,
    onUnauthorized,
    pickerKey,
    reviewsApiOverride,
    settingsApiOverride,
    syncApiOverride,
    vocabularyApiOverride,
  ]);

  return <AppServicesContext.Provider value={services}>{children}</AppServicesContext.Provider>;
}

export function useOptionalAppServices(): AppServices | null {
  return useContext(AppServicesContext);
}

export function useAppServices(): AppServices {
  const ctx = useContext(AppServicesContext);
  if (ctx === null) {
    throw new Error("useAppServices must be used within an AppServicesProvider");
  }
  return ctx;
}
