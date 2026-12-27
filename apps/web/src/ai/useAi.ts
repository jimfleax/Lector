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
import {
  type AiApiClient,
  type AiStructuredError,
  createAiApiClient,
  toAiStructuredError,
} from "./api.js";

export const DEFAULT_PROMPT_VERSION = "v1";
export const DEFAULT_POLICY_VERSION = "v1";
export const DEFAULT_RETENTION_DISCLOSURE =
  "Only the selected snippet is sent to an external AI provider. Providers may retain snippets per their policy.";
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
  readonly error: AiStructuredError | null;
  readonly loading: boolean;
  readonly pendingConsent: PendingAiConsent | null;
}

export interface UseAiOptions {
  readonly apiClient?: AiApiClient;
  readonly localCache?: LocalAiCache;
  readonly autoLoadCapabilities?: boolean;
}

export interface UseAiResult extends AiState {
  requestWithConsent(draft: AiDraftRequest): Promise<AiResponseData | null>;
  confirmConsentAndSend(): Promise<AiResponseData | null>;
  cancelConsent(): void;
  loadCapabilities(): Promise<AiCapabilitiesData | null>;
  loadUsage(): Promise<AiUsageData | null>;
  clearResult(): void;
}

export interface AiController extends UseAiResult {
  getState(): AiState;
}

function createRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "00000000-0000-4000-8000-000000000000";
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

function buildInitialState(): AiState {
  return {
    capabilities: null,
    usage: null,
    result: null,
    error: null,
    loading: false,
    pendingConsent: null,
  };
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
  let state: AiState = buildInitialState();

  function update(patch: Partial<AiState>): void {
    state = { ...state, ...patch };
    onStateChange?.(state);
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
    update({ loading: true, error: null });
    try {
      const capabilities = await apiClient.getCapabilities();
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

  async function requestWithConsent(draft: AiDraftRequest): Promise<AiResponseData | null> {
    const requestId = draft.requestId ?? createRequestId();
    update({ error: null });

    // Step 0: check local cache first — instant hit, 0 API calls, skips consent modal.
    try {
      const cached = await tryReadLocalCache(draft, requestId);
      if (cached !== null) {
        update({ result: cached, pendingConsent: null, error: null, loading: false });
        return cached;
      }
    } catch {
      // Cache read failures are non-fatal; fall through to consent prompt.
    }

    const pendingConsent = buildPendingConsent({ ...draft, requestId }, state.capabilities);
    update({ pendingConsent, loading: false });
    return null;
  }

  async function confirmConsentAndSend(): Promise<AiResponseData | null> {
    const pending = state.pendingConsent;
    if (!pending) {
      return null;
    }

    update({ loading: true, error: null });

    // Re-check local cache before network call.
    try {
      const cached = await tryReadLocalCache(pending.draft, pending.requestId);
      if (cached !== null) {
        update({ result: cached, pendingConsent: null, error: null, loading: false });
        return cached;
      }
    } catch {
      // Non-fatal cache error; proceed to network.
    }

    try {
      const response = await apiClient.requestAi(toAiRequestBody(pending));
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
      update({ result: response, pendingConsent: null, error: null, loading: false });
      return response;
    } catch (err) {
      // Non-blocking error: preserve pendingConsent so user can retry or cancel.
      update({ error: toAiStructuredError(err), loading: false });
      return null;
    }
  }

  function cancelConsent(): void {
    update({ pendingConsent: null, error: null, loading: false });
  }

  function clearResult(): void {
    update({ result: null, error: null });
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
    get error() {
      return state.error;
    },
    get loading() {
      return state.loading;
    },
    get pendingConsent() {
      return state.pendingConsent;
    },
    getState: () => state,
    requestWithConsent,
    confirmConsentAndSend,
    cancelConsent,
    loadCapabilities,
    loadUsage,
    clearResult,
  };
}

/**
 * Headless React hook for Phase 6 AI lookup with Step 0 local cache and explicit consent.
 * `autoLoadCapabilities` defaults to `false` (0 fetches on init).
 */
export function useAi(options: UseAiOptions = {}): UseAiResult {
  const { apiClient, localCache, autoLoadCapabilities = false } = options;
  const controllerRef = useRef<AiController | null>(null);
  const [state, setState] = useState<AiState>(buildInitialState);

  if (controllerRef.current === null) {
    controllerRef.current = createAiController(
      {
        ...(apiClient !== undefined ? { apiClient } : {}),
        ...(localCache !== undefined ? { localCache } : {}),
      },
      setState,
    );
  }

  useEffect(() => {
    if (!autoLoadCapabilities) {
      return;
    }
    void controllerRef.current?.loadCapabilities();
  }, [autoLoadCapabilities]);

  const requestWithConsent = useCallback(
    (draft: AiDraftRequest) =>
      controllerRef.current?.requestWithConsent(draft) ?? Promise.resolve(null),
    [],
  );
  const confirmConsentAndSend = useCallback(
    () => controllerRef.current?.confirmConsentAndSend() ?? Promise.resolve(null),
    [],
  );
  const cancelConsent = useCallback(() => {
    controllerRef.current?.cancelConsent();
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
    loadCapabilities,
    loadUsage,
    clearResult,
  };
}
