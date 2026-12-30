import {
  AI_CONSENT_VERSION,
  type AiCapabilitiesData,
  type AiRequest,
  type AiResponseData,
  type AiTask,
  type AiUsageData,
} from "@lector/contracts";
import type { LocalAiCache, LocalAiCacheKeyInput } from "@lector/platform-web";
import { useCallback, useEffect, useRef, useState } from "react";
import { readSwrCache, subscribeSwrInvalidation, writeSwrCache } from "../lib/swr-cache.js";
import {
  type AiApiClient,
  type AiStructuredError,
  createAiApiClient,
  toAiStructuredError,
} from "./api.js";
import {
  clearAcceptedAiConsentVersion,
  readAcceptedAiConsentVersion,
  writeAcceptedAiConsentVersion,
} from "./auto-lookup.js";

export const AI_CAPABILITIES_KEY = "ai:capabilities";

function normalizeSwrScope(accountId?: string | null): string | null {
  if (typeof accountId !== "string") {
    return null;
  }
  const trimmed = accountId.trim();
  return trimmed === "" ? null : trimmed;
}

export const DEFAULT_PROMPT_VERSION = "v1";
export const DEFAULT_POLICY_VERSION = "v1";
export const DEFAULT_RETENTION_DISCLOSURE =
  "Only this selected text is sent to our AI service — never your full book. The service may briefly keep it to answer your request and help prevent abuse.";
export const SNIPPET_PREVIEW_MAX_CHARS = 300;

export interface AiDraftRequest {
  readonly task: AiTask;
  readonly selectedText: string;
  readonly contextBefore?: string;
  readonly contextAfter?: string;
  readonly sourceLanguage?: string;
  readonly targetLanguage?: string;
  readonly requestId?: string;
  readonly consentVersion?: string;
  readonly promptVersion?: string;
  readonly policyVersion?: string;
}

export interface PendingAiConsent {
  readonly draft: AiDraftRequest;
  readonly requestId: string;
  readonly consentVersion: string;
  readonly snippetPreview: string;
  readonly isTruncated: boolean;
  readonly retentionDisclosure: string;
  readonly disclosureWarnings: readonly string[];
}

export interface AiState {
  readonly capabilities: AiCapabilitiesData | null;
  readonly usage: AiUsageData | null;
  readonly result: AiResponseData | null;
  readonly streamingText: string;
  readonly error: AiStructuredError | null;
  readonly loading: boolean;
  readonly pendingConsent: PendingAiConsent | null;
  readonly activeDraft: AiDraftRequest | null;
  readonly acceptedConsentVersion: string | null;
}

export interface UseAiOptions {
  readonly apiClient?: AiApiClient;
  readonly localCache?: LocalAiCache;
  readonly autoLoadCapabilities?: boolean;
  readonly storage?: Storage | null;
  readonly accountId?: string | null;
}

export interface RequestAiOptions {
  /** When true, skip consent prompt if `acceptedConsentVersion` matches current consentVersion. */
  readonly allowRememberedConsent?: boolean;
}

export interface UseAiResult extends AiState {
  requestWithConsent(
    draft: AiDraftRequest,
    options?: RequestAiOptions,
  ): Promise<AiResponseData | null>;
  confirmConsentAndSend(): Promise<AiResponseData | null>;
  cancelConsent(): void;
  revokeConsent(): void;
  cancelActiveRequest(): void;
  loadCapabilities(): Promise<AiCapabilitiesData | null>;
  loadUsage(): Promise<AiUsageData | null>;
  clearResult(): void;
}

export interface AiController extends UseAiResult {
  getState(): AiState;
  dispose(): void;
}

function createRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function buildSnippetPreview(text: string): {
  snippetPreview: string;
  isTruncated: boolean;
} {
  const trimmed = text.trim();
  if (trimmed.length <= SNIPPET_PREVIEW_MAX_CHARS) {
    return { snippetPreview: trimmed, isTruncated: false };
  }
  return {
    snippetPreview: `${trimmed.slice(0, SNIPPET_PREVIEW_MAX_CHARS)}…`,
    isTruncated: true,
  };
}

function buildContextText(draft: AiDraftRequest): string | undefined {
  const parts = [draft.contextBefore?.trim(), draft.contextAfter?.trim()].filter(
    (part): part is string => part !== undefined && part.length > 0,
  );
  return parts.length > 0 ? parts.join(" ") : undefined;
}

export function toLocalAiCacheKeyInput(
  draft: AiDraftRequest,
  capabilities?: AiCapabilitiesData | null,
): LocalAiCacheKeyInput {
  const contextText = buildContextText(draft);
  return {
    task: draft.task,
    selectedText: draft.selectedText,
    ...(contextText !== undefined ? { contextText } : {}),
    ...(draft.sourceLanguage !== undefined ? { sourceLanguage: draft.sourceLanguage } : {}),
    ...(draft.targetLanguage !== undefined ? { targetLanguage: draft.targetLanguage } : {}),
    promptVersion: draft.promptVersion ?? DEFAULT_PROMPT_VERSION,
    policyVersion: draft.policyVersion ?? capabilities?.policyVersion ?? DEFAULT_POLICY_VERSION,
  };
}

function buildInitialState(storage?: Storage | null, accountId?: string | null): AiState {
  const scope = normalizeSwrScope(accountId);
  const cachedCapabilities = scope
    ? (readSwrCache<AiCapabilitiesData>(scope, AI_CAPABILITIES_KEY)?.data ?? null)
    : null;
  return {
    capabilities: cachedCapabilities,
    usage: null,
    result: null,
    streamingText: "",
    error: null,
    loading: false,
    pendingConsent: null,
    activeDraft: null,
    acceptedConsentVersion: readAcceptedAiConsentVersion(storage),
  };
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function buildPendingConsent(
  draft: AiDraftRequest,
  capabilities: AiCapabilitiesData | null,
): PendingAiConsent {
  const { snippetPreview, isTruncated } = buildSnippetPreview(draft.selectedText);
  return {
    draft,
    requestId: draft.requestId ?? createRequestId(),
    consentVersion: draft.consentVersion ?? capabilities?.consentVersion ?? AI_CONSENT_VERSION,
    snippetPreview,
    isTruncated,
    retentionDisclosure: capabilities?.retentionDisclosure ?? DEFAULT_RETENTION_DISCLOSURE,
    disclosureWarnings: capabilities?.disclosureWarnings ?? [],
  };
}

function buildCachedResponse(
  requestId: string,
  task: AiTask,
  record: {
    readonly responseText: string;
    readonly modelId: string;
    readonly providerSlug: string;
    readonly cacheScope?: string | undefined;
  },
): AiResponseData {
  return {
    requestId,
    task,
    outputText: record.responseText,
    cacheScope: record.cacheScope === "shared_public" ? "shared_public" : "user_private",
    cacheTier: "client_idb",
    cacheHit: true,
    modelId: record.modelId,
    providerSlug: record.providerSlug,
    retentionClass: "safety_only_disclosed",
  };
}

function toAiRequestBody(pending: PendingAiConsent): AiRequest {
  const { draft } = pending;
  return {
    requestId: pending.requestId,
    task: draft.task,
    selectedText: draft.selectedText,
    consentVersion: pending.consentVersion,
    ...(draft.contextBefore !== undefined ? { contextBefore: draft.contextBefore } : {}),
    ...(draft.contextAfter !== undefined ? { contextAfter: draft.contextAfter } : {}),
    ...(draft.sourceLanguage !== undefined ? { sourceLanguage: draft.sourceLanguage } : {}),
    ...(draft.targetLanguage !== undefined ? { targetLanguage: draft.targetLanguage } : {}),
  };
}

/**
 * Pure headless state controller backing `useAi`.
 * Checks Step 0 local IDB cache BEFORE opening consent or calling network.
 */
export function createAiController(
  options: UseAiOptions = {},
  onStateChange?: (state: AiState) => void,
): AiController {
  const apiClient = options.apiClient ?? createAiApiClient();
  const localCache = options.localCache;
  const storage = options.storage;
  const scope = normalizeSwrScope(options.accountId);
  let state: AiState = buildInitialState(storage, scope);
  let activeGeneration = 0;
  let activeAbortController: AbortController | null = null;

  let disposed = false;

  function abortInFlight(): void {
    activeGeneration += 1;
    if (activeAbortController !== null) {
      try {
        activeAbortController.abort();
      } catch {
        // Ignore abort errors.
      }
      activeAbortController = null;
    }
  }

  function update(patch: Partial<AiState>): void {
    state = { ...state, ...patch };
    if (!disposed) {
      onStateChange?.(state);
    }
  }

  async function tryReadLocalCache(
    draft: AiDraftRequest,
    requestId: string,
  ): Promise<AiResponseData | null> {
    if (!localCache) {
      return null;
    }
    const keyInput = toLocalAiCacheKeyInput(draft, state.capabilities);
    const cached = await localCache.get(keyInput);
    if (!cached) {
      return null;
    }
    return buildCachedResponse(requestId, draft.task, cached);
  }

  async function loadCapabilities(): Promise<AiCapabilitiesData | null> {
    const cached = scope
      ? (readSwrCache<AiCapabilitiesData>(scope, AI_CAPABILITIES_KEY)?.data ?? null)
      : null;
    const hasCached = state.capabilities !== null || cached !== null;
    if (cached !== null && state.capabilities === null) {
      update({ capabilities: cached, error: null });
    } else if (!hasCached) {
      update({ loading: true, error: null });
    } else {
      update({ error: null });
    }
    try {
      const capabilities = await apiClient.getCapabilities();
      if (scope) {
        writeSwrCache(scope, AI_CAPABILITIES_KEY, capabilities);
      }
      update({ capabilities, loading: false });
      return capabilities;
    } catch (err) {
      update({ error: toAiStructuredError(err), loading: false });
      return null;
    }
  }

  async function loadUsage(): Promise<AiUsageData | null> {
    update({ loading: true, error: null });
    try {
      const usage = await apiClient.getUsage();
      update({ usage, loading: false });
      return usage;
    } catch (err) {
      update({ error: toAiStructuredError(err), loading: false });
      return null;
    }
  }

  async function executeNetworkRequest(pending: PendingAiConsent): Promise<AiResponseData | null> {
    abortInFlight();
    const generation = activeGeneration;
    const abortController = typeof AbortController === "function" ? new AbortController() : null;
    activeAbortController = abortController;

    update({
      loading: true,
      error: null,
      result: null,
      streamingText: "",
      pendingConsent: null,
      activeDraft: pending.draft,
    });

    // Re-check local cache before network call.
    try {
      const cached = await tryReadLocalCache(pending.draft, pending.requestId);
      if (generation !== activeGeneration) {
        return null;
      }
      if (cached !== null) {
        activeAbortController = null;
        update({
          result: cached,
          streamingText: "",
          pendingConsent: null,
          error: null,
          loading: false,
        });
        return cached;
      }
    } catch {
      // Non-fatal cache error; proceed to network.
    }

    try {
      const reqBody = toAiRequestBody(pending);
      let streamedSoFar = "";
      const response =
        typeof apiClient.requestAiStream === "function"
          ? await apiClient.requestAiStream(reqBody, {
              ...(abortController ? { signal: abortController.signal } : {}),
              onChunk: (delta) => {
                if (generation !== activeGeneration) {
                  return;
                }
                streamedSoFar += delta;
                update({ streamingText: streamedSoFar });
              },
            })
          : await apiClient.requestAi(
              reqBody,
              abortController ? { signal: abortController.signal } : undefined,
            );
      if (generation !== activeGeneration) {
        return null;
      }
      activeAbortController = null;
      if (localCache) {
        const keyInput = toLocalAiCacheKeyInput(pending.draft, state.capabilities);
        await localCache
          .set(keyInput, {
            responseText: response.outputText,
            modelId: response.modelId,
            providerSlug: response.providerSlug,
            cacheScope: response.cacheScope,
          })
          .catch(() => {
            // Non-fatal cache write failure.
          });
      }
      if (generation !== activeGeneration) {
        return null;
      }
      update({
        result: response,
        streamingText: "",
        pendingConsent: null,
        error: null,
        loading: false,
      });
      return response;
    } catch (err) {
      if (generation !== activeGeneration || isAbortError(err)) {
        return null;
      }
      activeAbortController = null;
      const structuredError = toAiStructuredError(err);
      const needsReconsent = structuredError.code === "AI_CONSENT_REQUIRED";
      const consentAlreadyAccepted =
        !needsReconsent &&
        state.acceptedConsentVersion !== null &&
        state.acceptedConsentVersion === pending.consentVersion;
      if (needsReconsent) {
        clearAcceptedAiConsentVersion(storage);
      }
      // Non-blocking error: only keep pendingConsent if consent has not been accepted yet
      // or the server explicitly requires re-consent for a newer policy version.
      update({
        error: structuredError,
        streamingText: "",
        pendingConsent: consentAlreadyAccepted ? null : pending,
        ...(needsReconsent ? { acceptedConsentVersion: null } : {}),
        loading: false,
      });
      return null;
    }
  }

  async function requestWithConsent(
    draft: AiDraftRequest,
    reqOptions?: RequestAiOptions,
  ): Promise<AiResponseData | null> {
    abortInFlight();
    const generation = activeGeneration;
    const requestId = draft.requestId ?? createRequestId();
    update({ error: null, activeDraft: draft });

    // Step 0: check local cache first — instant hit, 0 API calls, skips consent modal.
    try {
      const cached = await tryReadLocalCache(draft, requestId);
      if (generation !== activeGeneration) {
        return null;
      }
      if (cached !== null) {
        update({ result: cached, pendingConsent: null, error: null, loading: false });
        return cached;
      }
    } catch {
      // Cache read failures are non-fatal; fall through to consent prompt.
    }

    if (generation !== activeGeneration) {
      return null;
    }

    const pendingConsent = buildPendingConsent({ ...draft, requestId }, state.capabilities);
    if (
      reqOptions?.allowRememberedConsent &&
      state.acceptedConsentVersion !== null &&
      state.acceptedConsentVersion === pendingConsent.consentVersion
    ) {
      return executeNetworkRequest(pendingConsent);
    }

    update({ pendingConsent, result: null, loading: false });
    return null;
  }

  async function confirmConsentAndSend(): Promise<AiResponseData | null> {
    const pending = state.pendingConsent;
    if (!pending) {
      if (state.activeDraft) {
        const fallbackPending = buildPendingConsent(
          { ...state.activeDraft, requestId: createRequestId() },
          state.capabilities,
        );
        if (state.acceptedConsentVersion === fallbackPending.consentVersion) {
          return executeNetworkRequest(fallbackPending);
        }
      }
      return null;
    }
    writeAcceptedAiConsentVersion(pending.consentVersion, storage);
    update({ acceptedConsentVersion: pending.consentVersion });
    return executeNetworkRequest(pending);
  }

  function cancelConsent(): void {
    abortInFlight();
    update({ pendingConsent: null, error: null, loading: false });
  }

  function revokeConsent(): void {
    clearAcceptedAiConsentVersion(storage);
    update({ acceptedConsentVersion: null });
  }

  function cancelActiveRequest(): void {
    abortInFlight();
    update({ loading: false, streamingText: "" });
  }

  function clearResult(): void {
    abortInFlight();
    update({
      result: null,
      streamingText: "",
      error: null,
      pendingConsent: null,
      activeDraft: null,
      loading: false,
    });
  }

  return {
    get capabilities() {
      return state.capabilities;
    },
    get usage() {
      return state.usage;
    },
    get result() {
      return state.result;
    },
    get streamingText() {
      return state.streamingText;
    },
    get error() {
      return state.error;
    },
    get loading() {
      return state.loading;
    },
    get pendingConsent() {
      return state.pendingConsent;
    },
    get activeDraft() {
      return state.activeDraft;
    },
    get acceptedConsentVersion() {
      return state.acceptedConsentVersion;
    },
    getState: () => state,
    dispose: () => {
      disposed = true;
      abortInFlight();
    },
    requestWithConsent,
    confirmConsentAndSend,
    cancelConsent,
    revokeConsent,
    cancelActiveRequest,
    loadCapabilities,
    loadUsage,
    clearResult,
  };
}

/**
 * Headless React hook for Phase 6 AI lookup with Step 0 local cache and remembered consent.
 * `autoLoadCapabilities` defaults to `false` (0 fetches on init).
 */
export function useAi(options: UseAiOptions = {}): UseAiResult {
  const { apiClient, localCache, autoLoadCapabilities = false, storage, accountId } = options;
  const scope = normalizeSwrScope(accountId);
  const controllerRef = useRef<AiController | null>(null);
  const depsRef = useRef<{
    apiClient: AiApiClient | undefined;
    localCache: LocalAiCache | undefined;
    storage: Storage | null | undefined;
    scope: string | null;
  }>({ apiClient, localCache, storage, scope });
  const [state, setState] = useState<AiState>(() => buildInitialState(storage, scope));

  if (controllerRef.current === null) {
    controllerRef.current = createAiController(
      {
        ...(apiClient !== undefined ? { apiClient } : {}),
        ...(localCache !== undefined ? { localCache } : {}),
        ...(storage !== undefined ? { storage } : {}),
        ...(scope !== null ? { accountId: scope } : {}),
      },
      setState,
    );
  }

  useEffect(() => {
    const prev = depsRef.current;
    const changed =
      prev.apiClient !== apiClient ||
      prev.localCache !== localCache ||
      prev.storage !== storage ||
      prev.scope !== scope;
    if (changed) {
      controllerRef.current?.dispose();
      depsRef.current = { apiClient, localCache, storage, scope };
      const nextController = createAiController(
        {
          ...(apiClient !== undefined ? { apiClient } : {}),
          ...(localCache !== undefined ? { localCache } : {}),
          ...(storage !== undefined ? { storage } : {}),
          ...(scope !== null ? { accountId: scope } : {}),
        },
        setState,
      );
      controllerRef.current = nextController;
      setState(nextController.getState());
    }
  }, [apiClient, localCache, scope, storage]);

  useEffect(() => {
    return () => {
      controllerRef.current?.dispose();
    };
  }, []);

  useEffect(() => {
    if (!autoLoadCapabilities) {
      return;
    }
    void controllerRef.current?.loadCapabilities();
    if (!scope) {
      return;
    }
    return subscribeSwrInvalidation(scope, AI_CAPABILITIES_KEY, () => {
      void controllerRef.current?.loadCapabilities();
    });
  }, [autoLoadCapabilities, scope]);

  const requestWithConsent = useCallback(
    (draft: AiDraftRequest, reqOptions?: RequestAiOptions) =>
      controllerRef.current?.requestWithConsent(draft, reqOptions) ?? Promise.resolve(null),
    [],
  );
  const confirmConsentAndSend = useCallback(
    () => controllerRef.current?.confirmConsentAndSend() ?? Promise.resolve(null),
    [],
  );
  const cancelConsent = useCallback(() => {
    controllerRef.current?.cancelConsent();
  }, []);
  const revokeConsent = useCallback(() => {
    controllerRef.current?.revokeConsent();
  }, []);
  const cancelActiveRequest = useCallback(() => {
    controllerRef.current?.cancelActiveRequest();
  }, []);
  const loadCapabilities = useCallback(
    () => controllerRef.current?.loadCapabilities() ?? Promise.resolve(null),
    [],
  );
  const loadUsage = useCallback(
    () => controllerRef.current?.loadUsage() ?? Promise.resolve(null),
    [],
  );
  const clearResult = useCallback(() => {
    controllerRef.current?.clearResult();
  }, []);

  return {
    ...state,
    requestWithConsent,
    confirmConsentAndSend,
    cancelConsent,
    revokeConsent,
    cancelActiveRequest,
    loadCapabilities,
    loadUsage,
    clearResult,
  };
}
