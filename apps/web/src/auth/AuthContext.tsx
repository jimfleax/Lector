import type { ThemePreference, UserProfile } from "@lector/contracts";
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { getWebEnv } from "../env.js";
import { type AuthApiClient, AuthApiError, createAuthApiClient } from "./api-client.js";

export type AuthSessionStatus = "loading" | "signed_out" | "ready";

export interface AuthContextValue {
  readonly status: AuthSessionStatus;
  readonly user: UserProfile | null;
  readonly sessionChecked: boolean;
  readonly busy: boolean;
  readonly errorMessage: string | null;
  readonly authApi: AuthApiClient;
  refreshSession(): Promise<void>;
  signInWithCredential(credential: string): Promise<boolean>;
  updateThemePreference(theme: ThemePreference): Promise<void>;
  setAuthenticatedUser(user: UserProfile | null): void;
  setStatus(status: AuthSessionStatus): void;
  clearError(): void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function toSafeAuthMessage(error: unknown): string {
  if (error instanceof AuthApiError) {
    switch (error.code) {
      case "CSRF_REJECTED":
        return "Our security check failed. Please refresh the page and try again.";
      case "UNAUTHENTICATED":
        return "You were signed out. Please sign in again.";
      case "INVALID_ID_TOKEN":
        return "We couldn't verify your Google sign-in. Please try again.";
      case "ACCOUNT_UNAVAILABLE":
        return "This account isn't available right now. Please try again later.";
      case "CONFIG_UNAVAILABLE":
        return "Sign-in isn't set up yet. Please try again later.";
      case "VALIDATION_ERROR":
        return "Please check what you entered and try again.";
      default:
        return "Couldn't finish that right now. Please try again.";
    }
  }
  return "Something went wrong. Please try again.";
}

export interface AuthProviderProps {
  readonly children: ReactNode;
  readonly client?: AuthApiClient;
  readonly autoLoadSession?: boolean;
  readonly initialUser?: UserProfile | null;
  readonly onSignedOut?: () => void;
}

/**
 * Single owner of Lector's authentication session state.
 * Eliminates split state between `AuthPanel` and `App` (the root cause of the
 * reload-to-home race) and gives the entire tree a unified `useAuth()` hook.
 */
export function AuthProvider({
  children,
  client,
  autoLoadSession = true,
  initialUser = null,
  onSignedOut,
}: AuthProviderProps) {
  const authApi = useMemo(
    () => client ?? createAuthApiClient({ baseUrl: getWebEnv().apiBaseUrl }),
    [client],
  );

  const [status, setStatus] = useState<AuthSessionStatus>(() => {
    if (initialUser !== null) {
      return "ready";
    }
    return autoLoadSession ? "loading" : "signed_out";
  });
  const [user, setUser] = useState<UserProfile | null>(initialUser);
  const [sessionChecked, setSessionChecked] = useState(!autoLoadSession || initialUser !== null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const onSignedOutRef = useRef(onSignedOut);
  onSignedOutRef.current = onSignedOut;

  const refreshSession = useCallback(async () => {
    setStatus("loading");
    setErrorMessage(null);
    try {
      const session = await authApi.getSession();
      if (session.authenticated) {
        setUser(session.user);
        setStatus("ready");
      } else {
        setUser(null);
        setStatus("signed_out");
      }
    } catch (error) {
      setUser(null);
      setStatus("signed_out");
      setErrorMessage(toSafeAuthMessage(error));
    } finally {
      setSessionChecked(true);
    }
  }, [authApi]);

  const initialFetchRef = useRef(false);
  useEffect(() => {
    if (!autoLoadSession || initialUser !== null || initialFetchRef.current) {
      return;
    }
    initialFetchRef.current = true;
    void refreshSession();
  }, [autoLoadSession, initialUser, refreshSession]);

  const signInWithCredential = useCallback(
    async (credential: string): Promise<boolean> => {
      setBusy(true);
      setErrorMessage(null);
      try {
        const session = await authApi.signInWithGoogle({
          idToken: credential,
          platform: "web",
        });
        setUser(session.user);
        setStatus("ready");
        setSessionChecked(true);
        return true;
      } catch (error) {
        setErrorMessage(toSafeAuthMessage(error));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [authApi],
  );

  const updateThemePreference = useCallback(
    async (theme: ThemePreference) => {
      if (!user) {
        return;
      }
      setBusy(true);
      setErrorMessage(null);
      try {
        const updated = await authApi.updateMe({
          preferences: {
            ...user.preferences,
            theme,
          },
        });
        setUser(updated);
      } catch (error) {
        setErrorMessage(toSafeAuthMessage(error));
      } finally {
        setBusy(false);
      }
    },
    [authApi, user],
  );

  const setAuthenticatedUser = useCallback((nextUser: UserProfile | null) => {
    setUser(nextUser);
    if (nextUser === null) {
      setStatus("signed_out");
      onSignedOutRef.current?.();
    } else {
      setStatus("ready");
      setSessionChecked(true);
    }
  }, []);

  const clearError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      sessionChecked,
      busy,
      errorMessage,
      authApi,
      refreshSession,
      signInWithCredential,
      updateThemePreference,
      setAuthenticatedUser,
      setStatus,
      clearError,
    }),
    [
      authApi,
      busy,
      clearError,
      errorMessage,
      refreshSession,
      sessionChecked,
      setAuthenticatedUser,
      signInWithCredential,
      status,
      updateThemePreference,
      user,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Read the current `AuthContextValue` (throws if called outside `AuthProvider`). */
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (ctx === null) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}

/** Optional accessor used by standalone `AuthPanel` renders in legacy tests. */
export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}
