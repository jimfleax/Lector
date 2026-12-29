/**
 * @lector/platform-desktop
 * Desktop platform adapters: managed filesystem library, OS safeStorage,
 * PKCE loopback OAuth, and narrow IPC validators (Phase 9).
 */
export const PLATFORM_DESKTOP_ADAPTER = "desktop" as const;

export {
  createDesktopCredentialStore,
  type DesktopAuthStorageStatus,
  type DesktopCredentialStorageMode,
  type DesktopCredentialStore,
  type DesktopCredentialStoreOptions,
  type SafeStorageAdapter,
} from "./credential-store.js";
export {
  DESKTOP_IPC_CHANNELS,
  type DesktopIpcChannel,
  type DesktopIpcValidationError,
  type DesktopIpcValidationResult,
  isAllowedIpcChannel,
  validateIpcPayload,
} from "./ipc-validators.js";
export {
  ALLOWED_BOOK_EXTENSIONS,
  DEFAULT_MAX_BOOK_BYTES,
  type DesktopBookFormat,
  type DesktopFormatStorageBucket,
  type DesktopLibraryBook,
  type DesktopLibraryInfo,
  deleteLibraryBook,
  DuplicateDesktopBookError,
  getDirectorySizeBytes,
  getLibraryInfo,
  type ImportBookBytesInput,
  type ImportBookOptions,
  importBookFromBytes,
  importBookFromPath,
  LIBRARY_INDEX_FILENAME,
  listLibraryBooks,
  readLibraryBookBytes,
} from "./library-fs.js";
export {
  type ExternalBrowserOpener,
  type LoopbackOAuthCallback,
  type LoopbackOAuthOptions,
  type LoopbackOAuthServer,
  startLoopbackOAuthServer,
} from "./loopback-oauth.js";
export {
  type BuildGoogleDesktopAuthUrlOptions,
  buildGoogleDesktopAuthUrl,
  generateOAuthState,
  generatePkcePair,
  isStrictLoopbackRedirectUri,
  type PkcePair,
} from "./pkce.js";
