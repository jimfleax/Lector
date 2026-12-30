export const DRIVE_PICKER_SCRIPT_URL = "https://apis.google.com/js/api.js" as const;

export const DEFAULT_PICKER_MIME_TYPES = [
  "application/epub+zip",
  "application/pdf",
  "text/plain",
  "text/html",
] as const;

export type DrivePickerErrorCode =
  "PICKER_NOT_CONFIGURED" | "PICKER_LOAD_FAILED" | "PICKER_INVALID_SELECTION";

export class DrivePickerError extends Error {
  readonly code: DrivePickerErrorCode;

  constructor(code: DrivePickerErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "DrivePickerError";
    this.code = code;
  }
}

export interface NormalizedPickerFile {
  readonly driveFileId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes?: number;
}

export type PickerSelectionResult =
  | { readonly status: "selected"; readonly file: NormalizedPickerFile }
  | { readonly status: "cancelled" };

export interface DrivePickerLoader {
  isConfigured(): boolean;
  pickFile(options?: { readonly accessToken?: string }): Promise<PickerSelectionResult>;
}

export interface DrivePickerLoaderOptions {
  readonly apiKey?: string | undefined;
  readonly allowedMimeTypes?: readonly string[];
  readonly loadScript?: (url: string) => Promise<void>;
  readonly openPicker?: (context: {
    readonly apiKey: string;
    readonly accessToken?: string;
    readonly allowedMimeTypes: readonly string[];
  }) => Promise<PickerSelectionResult>;
}

function defaultLoadScript(url: string): Promise<void> {
  if (typeof document === "undefined") {
    return Promise.reject(
      new DrivePickerError(
        "PICKER_LOAD_FAILED",
        "Google Drive file selection only works in the app window.",
      ),
    );
  }
  const existing = document.querySelector(`script[src="${url}"]`);
  if (existing) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () =>
      reject(
        new DrivePickerError(
          "PICKER_LOAD_FAILED",
          "Couldn't load the Google Drive file chooser. Please check your connection and try again.",
        ),
      );
    document.head.appendChild(script);
  });
}

interface GooglePickerDocument {
  id?: unknown;
  name?: unknown;
  mimeType?: unknown;
  sizeBytes?: unknown;
}

interface GooglePickerResponse {
  action?: unknown;
  docs?: GooglePickerDocument[];
}

interface GooglePickerBuilderLike {
  addView(view: unknown): GooglePickerBuilderLike;
  setDeveloperKey(key: string): GooglePickerBuilderLike;
  setOAuthToken(token: string): GooglePickerBuilderLike;
  setCallback(cb: (data: GooglePickerResponse) => void): GooglePickerBuilderLike;
  build(): { setVisible(visible: boolean): void };
}

interface GoogleGlobalLike {
  picker?: {
    Action: { PICKED: string; CANCEL: string };
    DocsView: new () => { setMimeTypes(types: string): unknown };
    PickerBuilder: new () => GooglePickerBuilderLike;
  };
}

interface GapiGlobalLike {
  load(api: string, callback: () => void): void;
}

export function normalizePickerFile(raw: unknown): NormalizedPickerFile {
  if (typeof raw !== "object" || raw === null) {
    throw new DrivePickerError(
      "PICKER_INVALID_SELECTION",
      "We couldn't read the selected file's details. Please try again.",
    );
  }
  const doc = raw as Record<string, unknown>;
  const driveFileId =
    typeof doc.driveFileId === "string"
      ? doc.driveFileId.trim()
      : typeof doc.id === "string"
        ? doc.id.trim()
        : "";
  const name = typeof doc.name === "string" ? doc.name.trim() : "";
  const mimeType = typeof doc.mimeType === "string" ? doc.mimeType.trim() : "";

  if (!driveFileId || !name) {
    throw new DrivePickerError(
      "PICKER_INVALID_SELECTION",
      "That file selection was incomplete. Please try choosing a file again.",
    );
  }

  let sizeBytes: number | undefined;
  if (doc.sizeBytes !== undefined) {
    const parsedSize = typeof doc.sizeBytes === "number" ? doc.sizeBytes : Number(doc.sizeBytes);
    if (!Number.isFinite(parsedSize) || parsedSize < 0) {
      throw new DrivePickerError(
        "PICKER_INVALID_SELECTION",
        "Couldn't read the size of that file. Please try choosing another file.",
      );
    }
    sizeBytes = Math.trunc(parsedSize);
  }

  return {
    driveFileId,
    name,
    mimeType,
    ...(sizeBytes !== undefined ? { sizeBytes } : {}),
  };
}

async function defaultOpenPicker(context: {
  readonly apiKey: string;
  readonly accessToken?: string;
  readonly allowedMimeTypes: readonly string[];
}): Promise<PickerSelectionResult> {
  const gapi = (globalThis as { gapi?: GapiGlobalLike }).gapi;
  if (!gapi || typeof gapi.load !== "function") {
    throw new DrivePickerError(
      "PICKER_LOAD_FAILED",
      "Couldn't open the Google Drive file chooser right now. Please try again.",
    );
  }

  await new Promise<void>((resolve) => {
    gapi.load("picker", () => resolve());
  });

  const google = (globalThis as { google?: GoogleGlobalLike }).google;
  const pickerApi = google?.picker;
  if (!pickerApi) {
    throw new DrivePickerError(
      "PICKER_LOAD_FAILED",
      "Couldn't start the Google Drive file chooser right now. Please try again.",
    );
  }

  return new Promise<PickerSelectionResult>((resolve, reject) => {
    const docsView = new pickerApi.DocsView();
    if (context.allowedMimeTypes.length > 0) {
      docsView.setMimeTypes(context.allowedMimeTypes.join(","));
    }

    const builder = new pickerApi.PickerBuilder()
      .addView(docsView)
      .setDeveloperKey(context.apiKey)
      .setCallback((response: GooglePickerResponse) => {
        if (response.action === pickerApi.Action.CANCEL) {
          resolve({ status: "cancelled" });
          return;
        }
        if (response.action === pickerApi.Action.PICKED) {
          const firstDoc = response.docs?.[0];
          if (!firstDoc) {
            resolve({ status: "cancelled" });
            return;
          }
          try {
            resolve({ status: "selected", file: normalizePickerFile(firstDoc) });
          } catch (err) {
            reject(err);
          }
        }
      });

    if (context.accessToken) {
      builder.setOAuthToken(context.accessToken);
    }

    builder.build().setVisible(true);
  });
}

export function createDrivePickerLoader(options: DrivePickerLoaderOptions = {}): DrivePickerLoader {
  const apiKey = options.apiKey?.trim() || undefined;
  const allowedMimeTypes = options.allowedMimeTypes ?? DEFAULT_PICKER_MIME_TYPES;
  const loadScript = options.loadScript ?? defaultLoadScript;
  const openPicker = options.openPicker ?? defaultOpenPicker;

  let scriptLoadPromise: Promise<void> | null = null;

  function ensureScriptLoaded(): Promise<void> {
    if (!scriptLoadPromise) {
      scriptLoadPromise = loadScript(DRIVE_PICKER_SCRIPT_URL).catch((err) => {
        scriptLoadPromise = null;
        if (err instanceof DrivePickerError) {
          throw err;
        }
        throw new DrivePickerError(
          "PICKER_LOAD_FAILED",
          "Couldn't load the Google Drive file chooser. Please try again.",
          { cause: err },
        );
      });
    }
    return scriptLoadPromise;
  }

  return {
    isConfigured(): boolean {
      return apiKey !== undefined;
    },

    async pickFile(params: { readonly accessToken?: string } = {}): Promise<PickerSelectionResult> {
      if (apiKey === undefined) {
        throw new DrivePickerError(
          "PICKER_NOT_CONFIGURED",
          "Choosing files directly from Google Drive isn't set up right now.",
        );
      }

      await ensureScriptLoaded();
      const result = await openPicker({
        apiKey,
        allowedMimeTypes,
        ...(params.accessToken !== undefined ? { accessToken: params.accessToken } : {}),
      });

      if (result.status === "cancelled") {
        return result;
      }

      return {
        status: "selected",
        file: normalizePickerFile(result.file),
      };
    },
  };
}
