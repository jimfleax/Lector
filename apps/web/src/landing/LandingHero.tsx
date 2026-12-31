import { type MotionStyle, motion, useReducedMotion } from "motion/react";
import { Button } from "../components/ui/button.js";
import { NEO_SWISS_EASE } from "../components/ui/motion-primitives.js";
import { navigateToRouteState } from "../router.js";
import { EditorialWordReveal } from "./EditorialWordReveal.js";
import { OpenBookIllustration } from "./OpenBookIllustration.js";

export interface LandingHeroProps {
  readonly isRevealed?: boolean;
  readonly bookScrollStyle?: MotionStyle;
}

export const LANDING_HEADLINE = "A quiet home for every book you read.";
export const LANDING_SUBTITLE =
  "Your library, notes, and vocabulary across EPUB, PDF, and plain text, offline-first and yours.";

export function LandingHero({ isRevealed = true, bookScrollStyle }: LandingHeroProps) {
  const reducedMotion = useReducedMotion() === true;

  return (
    <div className="relative flex min-h-[var(--app-viewport-h,100svh)] w-full flex-col overflow-x-clip bg-[var(--background)] text-[var(--foreground)] sm:h-[var(--app-viewport-h,100dvh)] sm:overflow-hidden">
      <header className="relative z-10 w-full shrink-0 pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-3 sm:pt-[calc(env(safe-area-inset-top)+1.125rem)] sm:pb-4 lg:pt-[calc(env(safe-area-inset-top)+1.375rem)]">
        <div className="mx-auto flex w-full max-w-[1360px] items-center justify-between gap-4 px-[max(1.25rem,env(safe-area-inset-left))] sm:px-[max(2.5rem,env(safe-area-inset-left))] lg:px-[max(3.5rem,env(safe-area-inset-left))]">
          <span className="select-none font-display text-[1.75rem] font-medium leading-none tracking-[0.015em] text-[var(--ns-accent)]">
            Lector
          </span>
          <Button
            variant="default"
            size="default"
            className="min-h-11 px-5"
            onClick={() => navigateToRouteState({ kind: "signin" })}
          >
            Sign in
          </Button>
        </div>
      </header>

      <main className="relative flex min-h-0 flex-1 flex-col justify-center gap-10 pt-8 pb-8 sm:justify-between sm:gap-4 sm:pt-4 sm:pb-6 lg:gap-6 lg:pt-6 lg:pb-8">
        <section
          aria-label="Introduction"
          className="px-safe relative z-10 mx-auto flex w-full max-w-[780px] shrink-0 flex-col items-center px-4 text-center sm:px-6"
        >
          <EditorialWordReveal
            text={LANDING_HEADLINE}
            isRevealed={isRevealed}
            wordStagger={0.08}
            className="m-0 text-balance font-display text-[clamp(2.25rem,5.2vw,4.25rem)] font-normal leading-[1.06] tracking-[-0.025em] text-[var(--foreground)]"
          />

          <motion.p
            initial={reducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 8 }}
            animate={isRevealed ? { opacity: 1, y: 0 } : { opacity: 0, y: 8 }}
            transition={
              reducedMotion
                ? { duration: 0 }
                : { duration: 0.48, delay: 0.08, ease: NEO_SWISS_EASE }
            }
            className="m-0 mt-4 max-w-[50ch] font-sans text-[clamp(0.95rem,1.4vw,1.0625rem)] font-normal leading-[1.6] text-[var(--muted-foreground)] sm:mt-5"
          >
            {LANDING_SUBTITLE}
          </motion.p>

          <motion.div
            initial={reducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 8 }}
            animate={isRevealed ? { opacity: 1, y: 0 } : { opacity: 0, y: 8 }}
            transition={
              reducedMotion
                ? { duration: 0 }
                : { duration: 0.48, delay: 0.16, ease: NEO_SWISS_EASE }
            }
            className="mt-6 flex w-full flex-col items-center justify-center gap-2.5 sm:w-auto sm:flex-row sm:gap-x-5 sm:gap-y-3"
          >
            <Button
              variant="default"
              size="lg"
              className="w-full max-w-[18rem] sm:w-auto"
              onClick={() => navigateToRouteState({ kind: "signin" })}
            >
              Open your library
            </Button>
            <a
              href="#preview"
              onClick={(event) => {
                const preview = document.getElementById("preview");
                if (!preview) return;
                event.preventDefault();
                preview.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth" });
              }}
              className="touch-hit inline-flex min-h-11 items-center justify-center rounded-sm px-3 py-2 font-sans text-[0.875rem] text-[var(--muted-foreground)] underline decoration-[var(--border)] underline-offset-4 transition-colors duration-150 hover:text-[var(--foreground)] hover:decoration-[var(--ns-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)]"
            >
              See how it works
            </a>
          </motion.div>
        </section>

        <div className="relative flex min-h-[clamp(220px,52vw,420px)] w-full shrink-0 items-end justify-center sm:min-h-0 sm:flex-1 sm:shrink sm:pt-2">
          <OpenBookIllustration
            isRevealed={isRevealed}
            {...(bookScrollStyle ? { scrollStyle: bookScrollStyle } : {})}
          />
        </div>
      </main>
    </div>
  );
}
