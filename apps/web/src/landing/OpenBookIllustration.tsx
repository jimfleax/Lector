import { type MotionStyle, motion, useReducedMotion } from "motion/react";
import { resolvePublicAssetUrl } from "../asset-url.js";
import { NEO_SWISS_EASE } from "../components/ui/motion-primitives.js";

export const OPEN_BOOK_LIGHT_SRC = resolvePublicAssetUrl("media/open-book-light-v1.webp");
export const OPEN_BOOK_DARK_SRC = resolvePublicAssetUrl("media/open-book-dark-v1.webp");
export const OPEN_BOOK_WIDTH = 1182;
export const OPEN_BOOK_HEIGHT = 609;

export interface OpenBookIllustrationProps {
  readonly isRevealed?: boolean;
  readonly scrollStyle?: MotionStyle;
}

/**
 * Spine-end POV studio render of an open clothbound hardcover book with fanned lifted pages.
 * Serves matched transparent WebP renders for light and dark themes via CSS `.dark` visibility,
 * keeping instant theme switching, offline/Electron CSP safety, and compositor-only motion.
 */
export function OpenBookIllustration({
  isRevealed = true,
  scrollStyle,
}: OpenBookIllustrationProps) {
  const reducedMotion = useReducedMotion() === true;

  return (
    <motion.div
      {...(scrollStyle ? { style: scrollStyle } : {})}
      className="pointer-events-none relative mx-auto flex w-full max-w-[1160px] flex-col items-center justify-end px-2 select-none sm:h-full sm:min-h-0 sm:px-6"
      aria-hidden="true"
    >
      <motion.div
        initial={
          reducedMotion ? { opacity: 1, y: 0, scale: 1 } : { opacity: 0, y: 20, scale: 0.985 }
        }
        animate={isRevealed ? { opacity: 1, y: 0, scale: 1 } : { opacity: 0, y: 20, scale: 0.985 }}
        transition={
          reducedMotion ? { duration: 0 } : { duration: 0.78, delay: 0.1, ease: NEO_SWISS_EASE }
        }
        className="flex w-full flex-col items-center justify-end sm:h-full sm:min-h-0"
      >
        <motion.div
          className="relative flex w-full items-end justify-center sm:min-h-0 sm:flex-1"
          animate={isRevealed && !reducedMotion ? { y: [0, -5, 0] } : { y: 0 }}
          transition={
            isRevealed && !reducedMotion
              ? {
                  duration: 7,
                  repeat: Number.POSITIVE_INFINITY,
                  ease: "easeInOut",
                }
              : { duration: 0 }
          }
        >
          <img
            src={OPEN_BOOK_LIGHT_SRC}
            alt=""
            width={OPEN_BOOK_WIDTH}
            height={OPEN_BOOK_HEIGHT}
            loading="eager"
            fetchPriority="high"
            decoding="async"
            draggable={false}
            className="block max-h-full w-auto max-w-[min(100%,1020px)] object-contain object-bottom dark:hidden"
          />
          <img
            src={OPEN_BOOK_DARK_SRC}
            alt=""
            width={OPEN_BOOK_WIDTH}
            height={OPEN_BOOK_HEIGHT}
            loading="eager"
            fetchPriority="high"
            decoding="async"
            draggable={false}
            className="hidden max-h-full w-auto max-w-[min(100%,1020px)] object-contain object-bottom dark:block"
          />
        </motion.div>

        <motion.div
          className="mt-1 h-4 w-[42%] max-w-[400px] shrink-0 rounded-full bg-[var(--foreground)]/[0.06] blur-xl sm:mt-2 sm:h-5 dark:bg-black/50"
          animate={
            isRevealed && !reducedMotion
              ? { scaleX: [1, 0.94, 1], opacity: [0.9, 0.65, 0.9] }
              : { scaleX: 1, opacity: 0.9 }
          }
          transition={
            isRevealed && !reducedMotion
              ? {
                  duration: 7,
                  repeat: Number.POSITIVE_INFINITY,
                  ease: "easeInOut",
                }
              : { duration: 0 }
          }
        />
      </motion.div>
    </motion.div>
  );
}
