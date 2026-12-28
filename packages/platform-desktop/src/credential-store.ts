import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

export type DesktopCredentialStorageMode = "os_encrypted" | "session_only";

export interface DesktopAuthStorageStatus {
  mode: DesktopCredentialStorageMode;
  backend?: string;
  persistentAllowed: boolean;
  warning?: string;
}

export interface SafeStorageAdapter {
  isEncryptionAvailable(): boolean;
  getSelectedStorageBackend?(): string;
  encryptString(value: string): Uint8Array;
  decryptString(buf: Uint8Array): string;
}

export interface DesktopCredentialStoreOptions {
  adapter: SafeStorageAdapter;
  filePath: string;
  platform?: NodeJS.Platform;
}

export interface DesktopCredentialStore {
  getStorageStatus(): DesktopAuthStorageStatus;
  saveToken(key: string, value: string): void;
  getToken(key: string): string | null;
  deleteToken(key: string): void;
  clearAll(): void;
}

function assertValidKey(key: string): void {
  if (typeof key !== "string" || key.length === 0 || key.includes("\0")) {
    throw new Error("Credential key must be a non-empty string without null bytes");
  }
}

function resolveStorageStatus(
  adapter: SafeStorageAdapter,
  platform: NodeJS.Platform,
): DesktopAuthStorageStatus {
  const backend = adapter.getSelectedStorageBackend?.();
  const encryptionAvailable = adapter.isEncryptionAvailable();

  if (!encryptionAvailable) {
    return {
      mode: "session_only",
      ...(backend ? { backend } : {}),
      persistentAllowed: false,
      warning:
        "OS credential encryption is unavailable; tokens are stored in memory for this session only.",
    };
  }

  if (platform === "linux" && backend === "basic_text") {
    return {
      mode: "session_only",
      backend,
      persistentAllowed: false,
      warning:
        "Linux basic_text safeStorage backend is unencrypted; tokens are stored in memory for this session only.",
    };
  }

  return {
    mode: "os_encrypted",
    ...(backend ? { backend } : {}),
    persistentAllowed: true,
  };
}

function writeEncryptedFile(
  filePath: string,
  adapter: SafeStorageAdapter,
  tokens: Map<string, string>,
): void {
  const payload = JSON.stringify(Object.fromEntries(tokens));
  const encrypted = adapter.encryptString(payload);
  mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.tmp`;
  try {
    writeFileSync(tmpPath, encrypted, { mode: 0o600 });
    renameSync(tmpPath, filePath);
    chmodSync(filePath, 0o600);
  } catch (error) {
    try {
      if (existsSync(tmpPath)) {
        unlinkSync(tmpPath);
      }
    } catch {
      // Best-effort cleanup of temp file.
    }
    throw error;
  }
}

function readEncryptedFile(filePath: string, adapter: SafeStorageAdapter): Map<string, string> {
  if (!existsSync(filePath)) {
    return new Map<string, string>();
  }
  const encrypted = readFileSync(filePath);
  if (encrypted.byteLength === 0) {
    return new Map<string, string>();
  }
  const decrypted = adapter.decryptString(encrypted);
  const parsed = JSON.parse(decrypted) as unknown;
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return new Map<string, string>();
  }
  const map = new Map<string, string>();
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value === "string") {
      map.set(key, value);
    }
  }
  return map;
}

export function createDesktopCredentialStore(
  options: DesktopCredentialStoreOptions,
): DesktopCredentialStore {
  const { adapter, filePath } = options;
  if (typeof filePath !== "string" || filePath.trim().length === 0 || filePath.includes("\0")) {
    throw new Error("Credential store filePath must be a non-empty string without null bytes");
  }
  const platform = options.platform ?? process.platform;
  const status = resolveStorageStatus(adapter, platform);
  const memoryStore = new Map<string, string>();
  let loadedFromDisk = false;

  function ensureLoaded(): void {
    if (loadedFromDisk || !status.persistentAllowed) {
      return;
    }
    loadedFromDisk = true;
    const diskTokens = readEncryptedFile(filePath, adapter);
    for (const [key, value] of diskTokens) {
      memoryStore.set(key, value);
    }
  }

  return {
    getStorageStatus(): DesktopAuthStorageStatus {
      return { ...status };
    },

    saveToken(key: string, value: string): void {
      assertValidKey(key);
      if (typeof value !== "string") {
        throw new Error("Credential value must be a string");
      }
      ensureLoaded();
      memoryStore.set(key, value);
      if (status.persistentAllowed) {
        writeEncryptedFile(filePath, adapter, memoryStore);
      }
    },

    getToken(key: string): string | null {
      assertValidKey(key);
      ensureLoaded();
      return memoryStore.get(key) ?? null;
    },

    deleteToken(key: string): void {
      assertValidKey(key);
      ensureLoaded();
      memoryStore.delete(key);
      if (status.persistentAllowed) {
        writeEncryptedFile(filePath, adapter, memoryStore);
      }
    },

    clearAll(): void {
      memoryStore.clear();
      loadedFromDisk = true;
      if (existsSync(filePath)) {
        unlinkSync(filePath);
      }
    },
  };
}
