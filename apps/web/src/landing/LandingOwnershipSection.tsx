import { motion, useReducedMotion } from "motion/react";
import { Check, Cloud, FolderOpen, HardDrive, RefreshCw, StickyNote, WifiOff } from "lucide-react";
import { NEO_SWISS_EASE } from "../components/ui/motion-primitives.js";

const OWNERSHIP_POINTS = [
  {
    id: "drive",
    title: "Your Google Drive, strictly scoped",
    body: "Drive is optional. Lector works only with files it creates or files you explicitly pick through Google Picker.",
  },
  {
    id: "offline",
    title: "Truly offline-first",
    body: "Downloaded books stay on this device, so reading, highlights, notes, and vocabulary keep working without Wi-Fi.",
  },
  {
    id: "notes",
    title: "Notes outlive local copies",
    body: "Annotations and progress are stored separately from book files, so clearing a download never clears your thoughts.",
  },
] as const;

export function LandingOwnershipSection() {
  const reducedMotion = useReducedMotion() === true;

  return (
    <section
      aria-labelledby="landing-ownership-heading"
      className="relative w-full border-t border-[var(--border)] bg-[#F7F4EE] px-5 py-20 sm:px-10 sm:py-28 lg:py-32 dark:bg-[var(--surface-soft)]"
    >
      <motion.div
        initial={reducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 16 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.2 }}
        transition={reducedMotion ? { duration: 0 } : { duration: 0.52, ease: NEO_SWISS_EASE }}
        className="mx-auto flex w-full max-w-[1120px] flex-col gap-10 sm:gap-12"
      >
        <div className="max-w-[700px]">
          <h2
            id="landing-ownership-heading"
            className="m-0 mt-4 text-balance font-display text-[clamp(2.05rem,4vw,3.45rem)] font-normal leading-[1.05] tracking-[-0.025em] text-[var(--foreground)]"
          >
            Your books live with you, not on our servers.
          </h2>
          <p className="m-0 mt-5 max-w-[58ch] font-sans text-[clamp(0.95rem,1.3vw,1.05rem)] leading-[1.65] text-[var(--muted-foreground)]">
            Keep control of the files you open, the notes you make, and the copies you keep.
          </p>
        </div>

        <div className="grid border-y border-[var(--border)] md:grid-cols-3 md:divide-x md:divide-[var(--border)]">
          {OWNERSHIP_POINTS.map((point, index) => (
            <motion.article
              key={point.id}
              initial={reducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={
                reducedMotion
                  ? { duration: 0 }
                  : { duration: 0.34, delay: index * 0.05, ease: NEO_SWISS_EASE }
              }
              className="flex min-h-[330px] flex-col gap-7 border-b border-[var(--border)] py-7 md:border-b-0 md:px-7 md:first:pl-0 md:last:pr-0 lg:min-h-[350px]"
            >
              <span className="flex size-10 items-center justify-center rounded-[11px] bg-[var(--surface-soft)] text-[var(--ns-accent)]">
                {point.id === "drive" && <FolderOpen className="size-5" strokeWidth={1.6} />}
                {point.id === "offline" && <WifiOff className="size-5" strokeWidth={1.6} />}
                {point.id === "notes" && <StickyNote className="size-5" strokeWidth={1.6} />}
              </span>

              <div>
                <h3 className="m-0 max-w-[22ch] font-display text-[1.5rem] font-normal leading-[1.12] tracking-[-0.01em] text-[var(--foreground)]">
                  {point.title}
                </h3>
                <p className="m-0 mt-3 max-w-[31ch] font-sans text-[0.9rem] leading-[1.65] text-[var(--muted-foreground)]">
                  {point.body}
                </p>
              </div>

              <OwnershipMicroIllustration id={point.id} reducedMotion={reducedMotion} />
            </motion.article>
          ))}
        </div>
      </motion.div>
    </section>
  );
}

function OwnershipMicroIllustration({
  id,
  reducedMotion,
}: {
  id: "drive" | "offline" | "notes";
  reducedMotion: boolean;
}) {
  if (id === "drive") {
    return (
      <div className="mt-auto flex flex-col gap-3 font-sans text-[0.72rem] text-[var(--muted-foreground)]">
        <div className="flex items-center gap-2 text-[var(--foreground)]">
          <Cloud className="size-4 text-[var(--ns-accent)]" strokeWidth={1.6} />
          <span>My Drive / Lector / Books /</span>
        </div>
        <div className="flex items-center gap-2 rounded-[9px] bg-[var(--surface-soft)] px-3 py-2">
          <Check className="size-3.5 text-[var(--ns-accent)]" strokeWidth={2} />
          <span>Only selected files are available to Lector</span>
        </div>
      </div>
    );
  }

  if (id === "offline") {
    return (
      <div className="mt-auto flex items-center gap-3 rounded-[10px] bg-[var(--surface-soft)] px-3 py-3 font-sans text-[0.72rem] text-[var(--muted-foreground)]">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--background)] text-[var(--ns-accent)]">
          <HardDrive className="size-4" strokeWidth={1.6} />
        </span>
        <span>
          <strong className="block font-medium text-[var(--foreground)]">Reading data saved locally</strong>
          <span className="mt-0.5 block">Reconnect later to sync changes automatically.</span>
        </span>
        <motion.span
          aria-hidden="true"
          animate={reducedMotion ? { opacity: 1 } : { opacity: [0.35, 1, 0.35] }}
          transition={reducedMotion ? { duration: 0 } : { duration: 2.6, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" }}
          className="ml-auto shrink-0 text-[var(--ns-accent)]"
        >
          <RefreshCw className="size-4" strokeWidth={1.6} />
        </motion.span>
      </div>
    );
  }

  return (
      <div className="mt-auto flex flex-col gap-2 font-sans text-[0.72rem]">
      <div className="flex items-center gap-2 rounded-[9px] bg-[var(--surface-soft)] px-3 py-2 text-[var(--foreground)]">
        <StickyNote className="size-3.5 text-[var(--ns-accent)]" strokeWidth={1.6} />
        <span>Highlight + note</span>
        <span className="ml-auto text-[var(--ns-accent)]">kept separately</span>
      </div>
      <div className="flex items-center gap-2 text-[var(--muted-foreground)]">
        <Check className="size-3.5 text-[var(--ns-accent)]" strokeWidth={2} />
        <span>Clear the book copy. Keep the annotation.</span>
      </div>
    </div>
  );
}
