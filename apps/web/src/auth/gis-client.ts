export const GIS_SCRIPT_SRC = "https://accounts.google.com/gsi/client";
export const GIS_SCRIPT_TIMEOUT_MS = 10_000;

export interface PromptMomentNotification {
  isNotDisplayed(): boolean;
  isSkippedMoment(): boolean;
  isDismissedMoment(): boolean;
  getNotDisplayedReason?(): string;
  getSkippedReason?(): string;
  getDismissedReason?(): string;
}

export interface GoogleButtonOptions {
  readonly type: "standard" | "icon";
  readonly theme: "outline" | "filled_blue" | "filled_black";
  readonly size: "large" | "medium" | "small";
  readonly text: "signin_with" | "signup_with" | "continue_with" | "signin";
  readonly shape?: "rectangular" | "pill" | "circle" | "square";
}

export const GOOGLE_SIGN_IN_BUTTON_OPTIONS: GoogleButtonOptions = {
  type: "standard",
  theme: "outline",
  size: "large",
  text: "signin_with",
  shape: "pill",
};

export interface GoogleAccountsIdApi {
  initialize(config: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    nonce?: string;
  }): void;
  renderButton?(parent: HTMLElement, options: GoogleButtonOptions): void;
  prompt(momentListener?: (notification: PromptMomentNotification) => void): void;
}

export interface WindowWithGoogle extends Window {
  google?: {
    accounts?: {
      id?: GoogleAccountsIdApi;
    };
  };
}

export function shouldResetPromptBusy(notification: PromptMomentNotification): boolean {
  return (
    notification.isNotDisplayed() ||
    notification.isSkippedMoment() ||
    notification.isDismissedMoment()
  );
}

export function promptGoogleSignIn(
  idApi: GoogleAccountsIdApi,
  onUnavailable: (message: string) => void,
): void {
  idApi.prompt((notification) => {
    if (shouldResetPromptBusy(notification)) {
      onUnavailable(
        "Google Sign-In could not be displayed. Please try again or allow pop-ups and sign-in prompts in your browser.",
      );
    }
  });
}

let gisLoadPromise: Promise<void> | undefined;

export function resetGoogleIdentityScriptLoaderForTest(): void {
  gisLoadPromise = undefined;
}

export function loadGoogleIdentityScript(timeoutMs = GIS_SCRIPT_TIMEOUT_MS): Promise<void> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.reject(new Error("Google Sign-In is only available in the browser."));
  }
  const win = window as WindowWithGoogle;
  if (win.google?.accounts?.id) {
    return Promise.resolve();
  }
  if (gisLoadPromise !== undefined) {
    return gisLoadPromise;
  }

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = (script: HTMLScriptElement) => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      script.removeEventListener("load", onLoad);
      script.removeEventListener("error", onError);
    };

    const fail = (script: HTMLScriptElement, message: string) => {
      if (settled) return;
      settled = true;
      script.dataset.lectorLoadState = "error";
      cleanup(script);
      gisLoadPromise = undefined;
      reject(new Error(message));
    };

    const onLoad = () => {
      if (settled) return;
      settled = true;
      activeScript.dataset.lectorLoadState = "loaded";
      cleanup(activeScript);
      if ((window as WindowWithGoogle).google?.accounts?.id) {
        resolve();
        return;
      }
      gisLoadPromise = undefined;
      reject(new Error("Google Sign-In script loaded without exposing accounts API."));
    };

    const onError = () => {
      fail(activeScript, "Failed to load Google Sign-In script.");
    };

    let existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_SRC}"]`);
    if (existing !== null) {
      const state = existing.dataset.lectorLoadState;
      if (state === "error" || state === "loaded") {
        existing.remove();
        existing = null;
      }
    }

    const activeScript = existing ?? document.createElement("script");
    if (existing === null) {
      activeScript.src = GIS_SCRIPT_SRC;
      activeScript.async = true;
      activeScript.defer = true;
    }
    activeScript.dataset.lectorLoadState = "loading";
    activeScript.addEventListener("load", onLoad, { once: true });
    activeScript.addEventListener("error", onError, { once: true });

    timer = setTimeout(() => {
      fail(activeScript, "Timed out loading Google Sign-In script.");
    }, timeoutMs);

    if (existing === null) {
      document.head.appendChild(activeScript);
    }
  });

  return gisLoadPromise;
}
