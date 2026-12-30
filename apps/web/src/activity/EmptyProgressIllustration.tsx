import { motion, useReducedMotion } from "motion/react";
import { NEO_SWISS_EASE } from "../components/ui/motion-primitives.js";

/**
 * Quiet inline SVG line-art illustration for the Progress empty state.
 * Uses semantic CSS tokens so it adapts seamlessly to light/dark themes offline.
 */
export function EmptyProgressIllustration() {
  const reducedMotion = useReducedMotion();

  return (
    <svg
      width="156"
      height="88"
      viewBox="0 0 156 88"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      {/* Subtle desk hairline */}
      <line
        x1="14"
        y1="74"
        x2="142"
        y2="74"
        stroke="var(--dot-inactive)"
        strokeWidth="1.25"
        strokeLinecap="round"
      />

      {/* Open book spine shadow & outer cover */}
      <motion.path
        d="M36 69C49 65 65 65 78 71C91 65 107 65 120 69L122 39C108 35 92 35 78 41C64 35 48 35 34 39L36 69Z"
        stroke="var(--muted-foreground)"
        strokeWidth="1.4"
        strokeLinejoin="round"
        initial={reducedMotion ? { opacity: 1 } : { opacity: 0, pathLength: 0.4 }}
        animate={{ opacity: 1, pathLength: 1 }}
        transition={reducedMotion ? { duration: 0 } : { duration: 0.55, ease: NEO_SWISS_EASE }}
      />

      {/* Inner spine crease */}
      <line
        x1="78"
        y1="41"
        x2="78"
        y2="71"
        stroke="var(--muted-foreground)"
        strokeWidth="1.2"
        strokeLinecap="round"
        opacity="0.7"
      />

      {/* Delicate printed text lines left page */}
      <path
        d="M44 47H69M44 53H67M44 59H62"
        stroke="var(--dot-inactive)"
        strokeWidth="1.4"
        strokeLinecap="round"
      />

      {/* Delicate printed text lines right page */}
      <path
        d="M87 47H112M87 53H110M87 59H103"
        stroke="var(--dot-inactive)"
        strokeWidth="1.4"
        strokeLinecap="round"
      />

      {/* Dotted reading rhythm arc echoing DottedProgressBar */}
      <motion.path
        d="M48 27C62 12 94 12 108 27"
        stroke="var(--ns-accent)"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeDasharray="1 7"
        initial={reducedMotion ? { pathLength: 1, opacity: 0.9 } : { pathLength: 0, opacity: 0 }}
        animate={{ pathLength: 1, opacity: 0.9 }}
        transition={
          reducedMotion ? { duration: 0 } : { duration: 0.7, delay: 0.14, ease: NEO_SWISS_EASE }
        }
      />

      {/* Quiet bookmark ribbon rising at center */}
      <motion.path
        d="M78 41V22"
        stroke="var(--ns-accent)"
        strokeWidth="1.4"
        strokeLinecap="round"
        opacity="0.5"
        initial={reducedMotion ? { opacity: 0.5 } : { opacity: 0, pathLength: 0 }}
        animate={{ opacity: 0.5, pathLength: 1 }}
        transition={
          reducedMotion ? { duration: 0 } : { duration: 0.45, delay: 0.08, ease: NEO_SWISS_EASE }
        }
      />
      <circle cx="108" cy="27" r="2.75" fill="var(--ns-accent)" />
    </svg>
  );
}
