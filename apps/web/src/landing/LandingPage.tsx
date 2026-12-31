import { domAnimation, LazyMotion, MotionConfig, useReducedMotion, useScroll, useTransform } from "motion/react";
import { useRef } from "react";
import { LandingHero } from "./LandingHero.js";
import { LandingFormatsSection } from "./LandingFormatsSection.js";
import { LandingAiSection } from "./LandingAiSection.js";
import { LandingLibrarySection } from "./LandingLibrarySection.js";
import { LandingPortabilitySection } from "./LandingPortabilitySection.js";
import { LandingClosingSection } from "./LandingClosingSection.js";
import { LandingOwnershipSection } from "./LandingOwnershipSection.js";
import { LandingPreviewSection } from "./LandingPreviewSection.js";

export interface LandingPageProps {
  readonly isRevealed?: boolean;
}

/**
 * Public landing page combining the 100dvh open-book hero with the interactive
 * Section 2 product preview. Keeps scroll-linked parallax compositor-only and
 * disables it completely when `prefers-reduced-motion` is enabled.
 */
export function LandingPage({ isRevealed = true }: LandingPageProps) {
  const reducedMotion = useReducedMotion() === true;
  const heroContainerRef = useRef<HTMLDivElement | null>(null);
  const { scrollYProgress } = useScroll({
    target: heroContainerRef,
    offset: ["start start", "end start"],
  });

  const bookY = useTransform(scrollYProgress, [0, 1], [0, -34]);
  const bookOpacity = useTransform(scrollYProgress, [0, 0.9], [1, 0.25]);
  const bookScale = useTransform(scrollYProgress, [0, 1], [1, 0.96]);

  return (
    <LazyMotion features={domAnimation}>
      <MotionConfig reducedMotion="user">
        <div className="w-full overflow-x-clip bg-[var(--background)] text-[var(--foreground)]">
          <div className="landing-scroll-progress" aria-hidden="true" />
          <div ref={heroContainerRef} className="relative">
            <LandingHero
              isRevealed={isRevealed}
              {...(reducedMotion ? {} : { bookScrollStyle: { y: bookY, opacity: bookOpacity, scale: bookScale } })}
            />
          </div>

          <LandingPreviewSection />
          <LandingFormatsSection />
          <LandingOwnershipSection />
          <LandingAiSection />
          <LandingLibrarySection />
          <LandingPortabilitySection />
          <LandingClosingSection />
        </div>
      </MotionConfig>
    </LazyMotion>
  );
}
