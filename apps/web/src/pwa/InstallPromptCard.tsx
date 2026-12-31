import { Download, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { Button } from "../components/ui/button.js";
import { useContextMenuActions } from "../components/ui/context-menu.js";
import { NEO_SWISS_EASE } from "../components/ui/motion-primitives.js";

export interface InstallPromptCardProps {
  readonly onInstall: () => void;
  readonly onDismiss: () => void;
}

const TILE_SPRING = {
  type: "spring" as const,
  stiffness: 340,
  damping: 26,
  mass: 0.9,
};

function InstallPromptIllustration({ reducedMotion }: { readonly reducedMotion: boolean }) {
  return (
    <motion.div
      aria-hidden="true"
      className="relative flex size-[76px] shrink-0 items-center justify-center overflow-hidden rounded-[16px] bg-[var(--surface-soft)] select-none"
      initial={reducedMotion ? false : { opacity: 0, scale: 0.94 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={reducedMotion ? { duration: 0 } : { duration: 0.36, ease: NEO_SWISS_EASE }}
    >
      {/* Subtle home-screen dock grid hinting at pinning Lector */}
      <svg
        aria-hidden="true"
        viewBox="0 0 76 76"
        className="pointer-events-none absolute inset-0 size-full"
        fill="none"
      >
        <g stroke="var(--dot-inactive)" strokeWidth="1" strokeDasharray="2 3">
          <line x1="12" y1="61" x2="64" y2="61" />
        </g>
        <circle cx="24" cy="61" r="1.4" fill="var(--dot-inactive)" />
        <circle cx="38" cy="61" r="1.4" fill="var(--ns-accent)" opacity="0.45" />
        <circle cx="52" cy="61" r="1.4" fill="var(--dot-inactive)" />
        {/* Faint folio guide marks */}
        <circle cx="15" cy="16" r="1.25" fill="var(--ns-accent)" opacity="0.24" />
        <path
          d="M61 13.5v5M58.5 16h5"
          stroke="var(--ns-accent)"
          strokeWidth="1.2"
          strokeLinecap="round"
          opacity="0.28"
        />
      </svg>

      {/* Left peeking clothbound folio */}
      <motion.div
        className="absolute bottom-[21px] left-[22px] h-[36px] w-[26px] origin-bottom-right rounded-[4px] border border-[var(--border)] bg-[#dce4f2] shadow-[0_2px_6px_rgba(24,34,53,0.08)] dark:bg-[#22304a]"
        initial={reducedMotion ? { rotate: -10, x: -4, y: 1 } : { rotate: 0, x: 2, y: 4 }}
        animate={{ rotate: -10, x: -4, y: 1 }}
        variants={{
          hovered: reducedMotion ? {} : { rotate: -15, x: -6, y: 0 },
        }}
        transition={reducedMotion ? { duration: 0 } : { ...TILE_SPRING, delay: 0.14 }}
      >
        <div className="mx-1.5 mt-2 h-[1.5px] w-3 rounded-full bg-[var(--ns-accent)] opacity-35" />
        <div className="mx-1.5 mt-1 h-[1.5px] w-2 rounded-full bg-[var(--ns-accent)] opacity-25" />
      </motion.div>

      {/* Right peeking parchment folio */}
      <motion.div
        className="absolute right-[22px] bottom-[21px] h-[36px] w-[26px] origin-bottom-left rounded-[4px] border border-[var(--border)] bg-[#ebe6dc] shadow-[0_2px_6px_rgba(24,34,53,0.08)] dark:bg-[#2d2b28]"
        initial={reducedMotion ? { rotate: 10, x: 4, y: 1 } : { rotate: 0, x: -2, y: 4 }}
        animate={{ rotate: 10, x: 4, y: 1 }}
        variants={{
          hovered: reducedMotion ? {} : { rotate: 15, x: 6, y: 0 },
        }}
        transition={reducedMotion ? { duration: 0 } : { ...TILE_SPRING, delay: 0.18 }}
      >
        <div className="mx-1.5 mt-2 h-[1.5px] w-3 rounded-full bg-[#8f7b5d] opacity-40 dark:bg-[#cbb89d]" />
        <div className="mx-1.5 mt-1 h-[1.5px] w-2.5 rounded-full bg-[#8f7b5d] opacity-25 dark:bg-[#cbb89d]" />
      </motion.div>

      {/* Center Lector app icon tile settling into the dock */}
      <motion.div
        className="relative z-10 mb-1 flex size-[40px] items-center justify-center overflow-hidden rounded-[11px] border border-[var(--border)] bg-[var(--background)] shadow-[0_6px_16px_rgba(24,34,53,0.12),0_1px_2px_rgba(24,34,53,0.06)] dark:shadow-[0_6px_18px_rgba(0,0,0,0.45)]"
        initial={reducedMotion ? { y: 0, opacity: 1 } : { y: -7, opacity: 0.8 }}
        animate={{ y: 0, opacity: 1 }}
        variants={{
          hovered: reducedMotion ? {} : { y: -3 },
        }}
        transition={reducedMotion ? { duration: 0 } : { ...TILE_SPRING, delay: 0.06 }}
      >
        {/* Tiny bookmark ribbon */}
        <motion.span
          className="absolute top-0 right-[7px] h-[10px] w-[5px] origin-top rounded-b-[1.5px] bg-[var(--ns-accent)]"
          initial={reducedMotion ? { scaleY: 1 } : { scaleY: 0 }}
          animate={{ scaleY: 1 }}
          transition={
            reducedMotion ? { duration: 0 } : { duration: 0.34, delay: 0.24, ease: NEO_SWISS_EASE }
          }
          style={{ clipPath: "polygon(0 0, 100% 0, 100% 100%, 50% 76%, 0 100%)" }}
        />

        {/* Lector clothbound monogram mark */}
        <span
          className="text-[1.45rem] leading-none font-medium tracking-[-0.03em] text-[var(--ns-accent)]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          L
        </span>
        {/* Subtle folio baseline rule */}
        <span className="absolute right-[9px] bottom-[7px] left-[9px] h-[1px] rounded-full bg-[var(--dot-inactive)]" />
      </motion.div>
    </motion.div>
  );
}

export function InstallPromptCard({ onInstall, onDismiss }: InstallPromptCardProps) {
  const { openContextMenu } = useContextMenuActions();
  const reducedMotion = useReducedMotion() === true;

  return (
    <motion.div
      role="status"
      aria-live="polite"
      aria-label="Install Lector"
      initial={reducedMotion ? { opacity: 1, y: 0, scale: 1 } : { opacity: 0, y: 14, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.97 }}
      {...(reducedMotion ? {} : { whileHover: "hovered" })}
      transition={reducedMotion ? { duration: 0 } : { duration: 0.38, delay: 0.32, ease: NEO_SWISS_EASE }}
      onContextMenu={(event) => {
        openContextMenu(event, {
          label: "Install Lector",
          items: [
            {
              kind: "action",
              id: "pwa-install",
              label: "Install",
              icon: <Download className="size-4" strokeWidth={1.75} />,
              onSelect: onInstall,
            },
            {
              kind: "action",
              id: "pwa-dismiss-install",
              label: "Dismiss",
              icon: <X className="size-4" strokeWidth={1.75} />,
              onSelect: onDismiss,
            },
          ],
        });
      }}
      className="pointer-events-auto flex w-full max-w-[388px] items-center gap-3.5 rounded-[20px] border border-[var(--border)] bg-[var(--popover)] p-3.5 text-[var(--foreground)] shadow-[0_14px_38px_rgba(24,34,53,0.12),0_2px_8px_rgba(24,34,53,0.06)] sm:gap-4 sm:p-4 dark:shadow-[0_16px_42px_rgba(0,0,0,0.48)]"
    >
      <InstallPromptIllustration reducedMotion={reducedMotion} />

      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex flex-col gap-0.5">
          <h2 className="m-0 font-serif text-[1.125rem] leading-[1.2] font-medium tracking-[-0.015em] text-[var(--foreground)]">
            Install{" "}
            <span className="text-[var(--ns-accent)]" style={{ fontFamily: "var(--font-display)" }}>
              Lector
            </span>
          </h2>
          <p className="m-0 text-[0.79rem] leading-[1.38] text-[var(--muted-foreground)]">
            Add to your home screen for quiet, offline reading in one tap.
          </p>
        </div>

        <div className="flex items-center justify-end gap-1.5 sm:gap-2">
          <Button
            variant="ghost"
            size="sm"
            className="touch-hit"
            onClick={onDismiss}
            aria-label="Dismiss install prompt"
          >
            Later
          </Button>
          <motion.div {...(reducedMotion ? {} : { whileTap: { scale: 0.97 } })}>
            <Button size="sm" className="touch-hit" onClick={onInstall}>
              Install
            </Button>
          </motion.div>
        </div>
      </div>
    </motion.div>
  );
}
