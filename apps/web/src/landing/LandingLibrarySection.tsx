import { motion, useReducedMotion } from "motion/react";
import { BarChart3, BookOpen, Check, Layers3, LockKeyhole, Sparkles, Star, Target } from "lucide-react";
import { NEO_SWISS_EASE } from "../components/ui/motion-primitives.js";

const LIBRARY_POINTS = [
  {
    id: "organization",
    title: "Flexible organization",
    body: "Use built-in statuses or make custom collections. One book can belong to as many shelves as it needs.",
  },
  {
    id: "stats",
    title: "Honest reading statistics",
    body: "See real sessions, pace, and personal goals based on reading activity—not an open tab left behind.",
  },
  {
    id: "discovery",
    title: "Calm discovery & private reviews",
    body: "Keep ratings and reflections private, with interest-based suggestions and no noisy social feed.",
  },
] as const;

export function LandingLibrarySection() {
  const reducedMotion = useReducedMotion() === true;

  return (
    <section aria-labelledby="landing-library-heading" className="relative w-full border-t border-[var(--border)] bg-[#F7F4EE] px-5 py-20 sm:px-10 sm:py-28 lg:py-32 dark:bg-[var(--surface-soft)]">
      <motion.div
        initial={reducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 16 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.2 }}
        transition={reducedMotion ? { duration: 0 } : { duration: 0.52, ease: NEO_SWISS_EASE }}
        className="mx-auto flex w-full max-w-[1120px] flex-col gap-10 sm:gap-12"
      >
        <div className="max-w-[720px]">
          <h2 id="landing-library-heading" className="m-0 text-balance font-display text-[clamp(2.05rem,4vw,3.45rem)] font-normal leading-[1.05] tracking-[-0.025em] text-[var(--foreground)]">
            Built for readers, not algorithms.
          </h2>
          <p className="m-0 mt-5 max-w-[58ch] font-sans text-[clamp(0.95rem,1.3vw,1.05rem)] leading-[1.65] text-[var(--muted-foreground)]">
            A quieter library for keeping your books in order, noticing your own rhythm, and finding the next good thing.
          </p>
        </div>

        <div className="grid border-y border-[var(--border)] md:grid-cols-3 md:divide-x md:divide-[var(--border)]">
          {LIBRARY_POINTS.map((point, index) => (
            <motion.article
              key={point.id}
              initial={reducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={reducedMotion ? { duration: 0 } : { duration: 0.34, delay: index * 0.05, ease: NEO_SWISS_EASE }}
              className="flex min-h-0 flex-col gap-6 border-b border-[var(--border)] py-7 md:min-h-[360px] md:border-b-0 md:px-7 md:first:pl-0 md:last:pr-0 lg:min-h-[390px]"
            >
              <span className="flex size-10 items-center justify-center rounded-[10px] bg-[var(--surface-soft)] text-[var(--ns-accent)]">
                {point.id === "organization" && <Layers3 className="size-5" strokeWidth={1.6} />}
                {point.id === "stats" && <BarChart3 className="size-5" strokeWidth={1.6} />}
                {point.id === "discovery" && <LockKeyhole className="size-5" strokeWidth={1.6} />}
              </span>
              <div>
                <h3 className="m-0 max-w-[22ch] font-display text-[1.5rem] font-normal leading-[1.12] tracking-[-0.01em] text-[var(--foreground)]">{point.title}</h3>
                <p className="m-0 mt-3 max-w-[31ch] font-sans text-[0.9rem] leading-[1.65] text-[var(--muted-foreground)]">{point.body}</p>
              </div>
              <LibraryIllustration id={point.id} reducedMotion={reducedMotion} />
            </motion.article>
          ))}
        </div>
      </motion.div>
    </section>
  );
}

function LibraryIllustration({ id, reducedMotion }: { id: (typeof LIBRARY_POINTS)[number]["id"]; reducedMotion: boolean }) {
  if (id === "organization") {
    return (
      <div className="mt-auto flex flex-col gap-2 font-sans text-[0.7rem] text-[var(--muted-foreground)]" aria-label="Library organization preview">
        <div className="flex items-center gap-2 border-b border-[var(--border)] pb-2 text-[var(--foreground)]"><BookOpen className="size-3.5 text-[var(--ns-accent)]" strokeWidth={1.6} /><span>My library</span><span className="ml-auto text-[var(--footnote)]">24 books</span></div>
        <div className="grid grid-cols-[auto_1fr_auto] items-center gap-2 rounded-[8px] bg-[var(--surface-soft)] px-2.5 py-2"><span className="size-5 rounded-[3px] bg-[#D4A373]" /><span>Reading</span><span className="text-[var(--footnote)]">06</span></div>
        <div className="grid grid-cols-[auto_1fr_auto] items-center gap-2 px-2.5 py-1"><span className="size-5 rounded-[3px] bg-[#9AB8A5]" /><span>Weekend essays</span><Check className="size-3.5 text-[var(--ns-accent)]" strokeWidth={2} /></div>
        <p className="m-0 pl-2.5 text-[0.64rem] text-[var(--footnote)]">One book, multiple collections</p>
      </div>
    );
  }

  if (id === "stats") {
    return (
      <div className="mt-auto rounded-[10px] bg-[var(--surface-soft)] px-3 py-3 font-sans" aria-label="Honest reading statistics preview">
        <div className="flex items-center justify-between text-[0.68rem]"><span className="flex items-center gap-1.5 font-medium text-[var(--foreground)]"><Target className="size-3.5 text-[var(--ns-accent)]" strokeWidth={1.6} />This week</span><span className="text-[var(--footnote)]">4 sessions</span></div>
        <div className="mt-3 flex h-16 items-end gap-2 border-b border-[var(--border)] px-1">
          {[34, 48, 26, 58, 42, 52, 20].map((height, index) => <motion.span key={index} aria-hidden="true" animate={reducedMotion ? { scaleY: 1 } : { scaleY: [0.88, 1, 0.94] }} transition={reducedMotion ? { duration: 0 } : { duration: 2.8, delay: index * 0.08, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" }} style={{ height: `${height}%`, transformOrigin: "bottom" }} className={`block w-full rounded-t-[3px] ${index === 4 ? "bg-[var(--ns-accent)]" : "bg-[var(--border)]"}`} />)}
        </div>
        <div className="mt-2 flex justify-between text-[0.62rem] text-[var(--muted-foreground)]"><span>42 min average</span><span>8 pages / min</span></div>
      </div>
    );
  }

  return (
    <div className="mt-auto flex flex-col gap-2 font-sans" aria-label="Private discovery preview">
      <div className="rounded-[9px] border border-[var(--border)] px-3 py-2.5"><div className="flex items-center justify-between"><span className="text-[0.7rem] font-medium text-[var(--foreground)]">The quiet reading list</span><span className="flex gap-0.5 text-[var(--ns-accent)]">{[0, 1, 2, 3, 4].map((star) => <Star key={star} className="size-2.5" fill="currentColor" strokeWidth={1.4} />)}</span></div><p className="m-0 mt-1 text-[0.64rem] italic text-[var(--muted-foreground)]">“For slow mornings and long trains.”</p><div className="mt-2 flex items-center gap-1.5 text-[0.6rem] text-[var(--footnote)]"><LockKeyhole className="size-3" strokeWidth={1.6} />Private to you</div></div>
      <div className="flex items-center gap-2 rounded-[8px] bg-[var(--surface-soft)] px-2.5 py-2 text-[0.66rem] text-[var(--muted-foreground)]"><Sparkles className="size-3.5 shrink-0 text-[var(--ns-accent)]" strokeWidth={1.6} /><span><strong className="font-medium text-[var(--foreground)]">Try next:</strong> essays on attention</span></div>
    </div>
  );
}
