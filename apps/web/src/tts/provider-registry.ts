import { createWebSpeechTtsProvider } from "./providers/web-speech-provider.js";
import type { TtsProvider, TtsProviderId } from "./types.js";

export interface TtsProviderRegistry {
  register(provider: TtsProvider): void;
  unregister(id: TtsProviderId): void;
  get(id: TtsProviderId): TtsProvider | undefined;
  listAll(): readonly TtsProvider[];
  listSupported(): readonly TtsProvider[];
  resolveActive(preferredId?: TtsProviderId | undefined): TtsProvider | null;
}

/**
 * Lightweight plugin registry decoupling reader UI & playback logic from any
 * specific TTS backend. Register future providers (Electron native OS IPC,
 * Piper WASM, Kokoro ONNX, cloud neural TTS) via `registry.register(provider)`.
 */
export function createTtsProviderRegistry(
  initialProviders: readonly TtsProvider[] = [],
): TtsProviderRegistry {
  const providers = new Map<TtsProviderId, TtsProvider>();
  for (const provider of initialProviders) {
    providers.set(provider.id, provider);
  }

  return {
    register(provider: TtsProvider) {
      providers.set(provider.id, provider);
    },
    unregister(id: TtsProviderId) {
      providers.delete(id);
    },
    get(id: TtsProviderId) {
      return providers.get(id);
    },
    listAll() {
      return Array.from(providers.values());
    },
    listSupported() {
      return Array.from(providers.values()).filter((p) => {
        try {
          return p.isSupported();
        } catch {
          return false;
        }
      });
    },
    resolveActive(preferredId?: TtsProviderId | undefined) {
      if (preferredId) {
        const preferred = providers.get(preferredId);
        if (preferred) {
          try {
            if (preferred.isSupported()) {
              return preferred;
            }
          } catch {
            // Fall through to next supported provider.
          }
        }
      }
      for (const candidate of providers.values()) {
        try {
          if (candidate.isSupported()) {
            return candidate;
          }
        } catch {
          // Skip failing probe.
        }
      }
      return null;
    },
  };
}

export const defaultTtsRegistry: TtsProviderRegistry = createTtsProviderRegistry([
  createWebSpeechTtsProvider(),
]);
