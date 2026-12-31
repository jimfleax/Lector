import { Loader2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { MouseEventHandler, RefObject } from "react";
import { AppLink } from "../AppLink.js";

export interface DesktopSignInConfig {
  readonly busy: boolean;
  readonly message?: string | null | undefined;
  readonly warning?: string | null | undefined;
  readonly onSignIn: () => void;
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M17.64 9.205c0-.639-.057-1.252-.164-1.841H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615Z"
      />
      <path
        fill="#34A853"
        d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18Z"
      />
      <path
        fill="#FBBC05"
        d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332Z"
      />
      <path
        fill="#EA4335"
        d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58Z"
      />
    </svg>
  );
}

export interface AuthGoogleButtonProps {
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly onClick: () => void;
}

export function AuthGoogleButton({ busy, disabled, onClick }: AuthGoogleButtonProps) {
  return (
    <button
      type="button"
      className="lector-auth-google-btn inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2.5 rounded-xl border px-4 py-2.5 font-sans text-[0.9rem] font-medium tracking-[0.005em] appearance-none box-border disabled:cursor-wait disabled:opacity-90"
      onClick={onClick}
      disabled={disabled}
      aria-busy={busy || undefined}
      aria-live={busy ? "polite" : undefined}
    >
      {busy ? (
        <>
          <Loader2 className="h-[18px] w-[18px] animate-spin" aria-hidden="true" />
          <span>Signing in…</span>
        </>
      ) : (
        <>
          <GoogleMark />
          <span>Sign in with Google</span>
        </>
      )}
    </button>
  );
}

export interface AuthSignedOutViewProps {
  readonly containerClass: string;
  readonly configured: boolean;
  readonly busy: boolean;
  readonly gisButtonRendered: boolean;
  readonly gisFallbackVisible: boolean;
  readonly hideFootnote: boolean;
  readonly errorMessage: string | null;
  readonly googleButtonRef: RefObject<HTMLDivElement | null>;
  readonly desktopSignIn?: DesktopSignInConfig | undefined;
  readonly onGoogleSignIn: () => void;
  readonly onContextMenu: MouseEventHandler<HTMLElement>;
}

export function AuthSignedOutView({
  containerClass,
  configured,
  busy,
  gisButtonRendered,
  gisFallbackVisible,
  hideFootnote,
  errorMessage,
  googleButtonRef,
  desktopSignIn,
  onGoogleSignIn,
  onContextMenu,
}: AuthSignedOutViewProps) {
  const innerContent = desktopSignIn ? (
    <>
      <AuthGoogleButton
        busy={desktopSignIn.busy}
        disabled={desktopSignIn.busy}
        onClick={desktopSignIn.onSignIn}
      />

      {desktopSignIn.warning && (
        <p className="mt-3 mb-0 text-center font-sans text-[0.75rem] leading-relaxed text-[var(--footnote,var(--muted-foreground))]">
          {desktopSignIn.warning}
        </p>
      )}

      {desktopSignIn.message && (
        <p
          role="alert"
          className="mt-3 mb-0 rounded-[12px] border border-[var(--destructive)]/25 bg-[var(--destructive-soft)] px-3.5 py-2.5 text-center font-sans text-[0.8125rem] leading-snug text-[var(--destructive)]"
        >
          {desktopSignIn.message}
        </p>
      )}
    </>
  ) : (
    <>
      {configured && (
        <div
          ref={googleButtonRef}
          data-testid="google-signin-button-container"
          className={busy ? "hidden" : "flex w-full justify-center"}
          style={{ minHeight: !busy && gisButtonRendered && !gisFallbackVisible ? 44 : 0 }}
        />
      )}

      {(!configured || !gisButtonRendered || gisFallbackVisible || busy) && (
        <AuthGoogleButton busy={busy} disabled={busy || !configured} onClick={onGoogleSignIn} />
      )}

      {!configured && (
        <p className="mt-3 mb-0 text-center font-sans text-[0.75rem] leading-relaxed text-[var(--footnote,var(--muted-foreground))]">
          Google Sign-In isn&apos;t available right now.
        </p>
      )}

      {!hideFootnote && (
        <p className="mx-auto mt-10 mb-0 max-w-[32ch] text-center font-sans text-[0.75rem] leading-relaxed text-[var(--footnote,var(--muted-foreground))]">
          By signing in, you agree to our{" "}
          <AppLink
            to={{ kind: "legal", route: "terms" }}
            className="text-[var(--muted-foreground)] underline underline-offset-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)]"
          >
            Terms of Service
          </AppLink>{" "}
          and{" "}
          <AppLink
            to={{ kind: "legal", route: "privacy" }}
            className="text-[var(--muted-foreground)] underline underline-offset-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)]"
          >
            Privacy Policy
          </AppLink>
          .
        </p>
      )}

      <AnimatePresence>
        {errorMessage !== null && (
          <motion.div
            key="auth-signed-out-error"
            role="alert"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="box-border mt-4 w-full select-text rounded-[16px] border border-[var(--destructive)]/25 bg-[var(--destructive-soft)] px-3.5 py-2.5 text-left font-sans text-[0.8125rem] leading-snug text-[var(--destructive)]"
          >
            {errorMessage}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );

  return (
    <section
      aria-label="Sign in to Lector"
      onContextMenu={onContextMenu}
      className={`${containerClass} flex flex-col items-center text-center`}
    >
      <h2 className="m-0 font-display text-[clamp(1.75rem,3.6vw,3.25rem)] font-normal leading-[1.08] tracking-[-0.02em] text-[var(--foreground)]">
        Read without distraction
      </h2>
      <p className="mx-auto mt-2.5 mb-7 max-w-[36ch] font-sans text-[0.9rem] leading-relaxed text-[var(--muted-foreground)] sm:mt-3 sm:mb-11 sm:text-[0.9375rem]">
        Your library, notes, and progress in one quiet place.
      </p>

      <div className="box-border flex w-full max-w-[340px] flex-col items-center">
        {innerContent}
      </div>
    </section>
  );
}
