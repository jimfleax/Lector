import { motion, useReducedMotion } from "motion/react";
import { NEO_SWISS_EASE } from "../components/ui/motion-primitives.js";

export interface EditorialWordRevealProps {
  readonly text: string;
  readonly isRevealed: boolean;
  readonly delayOffset?: number;
  readonly wordStagger?: number;
  readonly className?: string;
}

/**
 * Lightweight, compositor-only (`opacity` + `y`) staggered word reveal for display headings.
 * Keeps a single accessible `sr-only` copy for screen readers and SEO while animating words
 * smoothly once the enclosing view is revealed.
 */
export function EditorialWordReveal({
  text,
  isRevealed,
  delayOffset = 0.08,
  wordStagger = 0.045,
  className,
}: EditorialWordRevealProps) {
  const reducedMotion = useReducedMotion() === true;
  const words = text.split(/\s+/).filter(Boolean);

  if (reducedMotion) {
    return <h1 className={className}>{text}</h1>;
  }

  return (
    <h1 className={className}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true" className="inline-flex flex-wrap justify-center gap-x-[0.26em]">
        {words.map((word, index) => (
          <motion.span
            // Words in a static headline can repeat, so position is part of identity.
            // biome-ignore lint/suspicious/noArrayIndexKey: static headline words never reorder
            key={`${word}-${index}`}
            className="inline-block"
            initial={{ opacity: 0, y: 12 }}
            animate={isRevealed ? { opacity: 1, y: 0 } : { opacity: 0, y: 12 }}
            transition={{
              duration: 0.56,
              delay: delayOffset + index * wordStagger,
              ease: NEO_SWISS_EASE,
            }}
          >
            {word}
          </motion.span>
        ))}
      </span>
    </h1>
  );
}
