import { motion, useReducedMotion } from "motion/react";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { Button } from "../components/ui/button.js";
import { NEO_SWISS_EASE } from "../components/ui/motion-primitives.js";
import { navigateToRouteState } from "../router.js";

const FAQ_ITEMS = [
  {
    question: "Does Lector read my whole Google Drive?",
    answer: "No. Drive is optional, and Lector only sees files you create in Lector or explicitly choose through Google Picker.",
  },
  {
    question: "Can I import DRM-protected Kindle books?",
    answer: "No. Lector supports DRM-free files and does not bypass DRM protection. DRM-free MOBI and AZW3 files are supported.",
  },
  {
    question: "Is Lector free, and why might AI occasionally be unavailable?",
    answer: "Lector is free. Contextual AI uses verified free model capacity, so a lookup can be unavailable when that capacity is busy; reading itself keeps working.",
  },
  {
    question: "Can I join Lector today?",
    answer: "Yes. You can create an account and start building your personal reading space today.",
  },
  {
    question: "What happens to my notes if I leave?",
    answer: "Export them first as part of your Lector ZIP. If you delete your account, Lector deletes its account data and revokes tokens; Google Drive files are never removed without a separate confirmation.",
  },
] as const;

export function LandingClosingSection() {
  const reducedMotion = useReducedMotion() === true;
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  return (
    <>
      <section aria-labelledby="landing-faq-heading" className="relative w-full border-t border-[var(--border)] bg-[#F7F4EE] px-5 py-20 sm:px-10 sm:py-28 lg:py-32 dark:bg-[var(--surface-soft)]">
        <motion.div initial={reducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 16 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.2 }} transition={reducedMotion ? { duration: 0 } : { duration: 0.52, ease: NEO_SWISS_EASE }} className="mx-auto flex w-full max-w-[900px] flex-col gap-8">
          <div className="max-w-[680px]"><h2 id="landing-faq-heading" className="m-0 font-display text-[clamp(2.05rem,4vw,3.45rem)] font-normal leading-[1.05] tracking-[-0.025em] text-[var(--foreground)]">A few practical answers.</h2><p className="m-0 mt-5 max-w-[58ch] font-sans text-[0.95rem] leading-[1.65] text-[var(--muted-foreground)]">What to know before you bring your first book across.</p></div>
          <div className="border-y border-[var(--border)]">
            {FAQ_ITEMS.map((item, index) => {
              const isOpen = openIndex === index;
              const panelId = `landing-faq-panel-${index}`;
              return <div key={item.question} className="border-b border-[var(--border)] last:border-b-0"><button type="button" aria-expanded={isOpen} aria-controls={panelId} onClick={() => setOpenIndex(isOpen ? null : index)} className="flex min-h-14 w-full items-center justify-between gap-5 py-4 text-left font-sans text-[0.94rem] font-medium text-[var(--foreground)] transition-colors duration-150 hover:text-[var(--ns-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)]"><span>{item.question}</span><ChevronDown className={`size-4 shrink-0 text-[var(--muted-foreground)] transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`} strokeWidth={1.7} /></button><div className={`grid transition-[grid-template-rows] duration-250 ease-out ${isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}><div className="min-h-0 overflow-hidden"><div id={panelId} role="region" className="max-w-[68ch] pb-5 pr-8 font-sans text-[0.86rem] leading-[1.65] text-[var(--muted-foreground)]">{item.answer}</div></div></div></div>;
            })}
          </div>
        </motion.div>
      </section>

      <section aria-labelledby="landing-closing-heading" className="relative w-full border-t border-[var(--border)] bg-white px-5 py-20 text-center sm:px-10 sm:py-28 lg:py-32 dark:bg-[var(--background)]">
        <motion.div initial={reducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 16 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.2 }} transition={reducedMotion ? { duration: 0 } : { duration: 0.48, ease: NEO_SWISS_EASE }} className="mx-auto flex max-w-[720px] flex-col items-center">
          <h2 id="landing-closing-heading" className="m-0 text-balance font-display text-[clamp(2.35rem,5vw,4.25rem)] font-normal leading-[1.04] tracking-[-0.03em] text-[var(--foreground)]">Open a book. Leave the noise outside.</h2>
          <Button variant="default" size="lg" className="mt-8" onClick={() => navigateToRouteState({ kind: "signin" })}>Continue with Google</Button>
          <p className="m-0 mt-4 font-sans text-[0.7rem] tracking-[0.03em] text-[var(--muted-foreground)]">Free to start · Your library, your data</p>
        </motion.div>
      </section>

      <footer className="w-full border-t border-[var(--border)] bg-[#F7F4EE] px-5 py-12 sm:px-10 sm:py-16 dark:bg-[var(--surface-soft)]">
        <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-9 sm:flex-row sm:items-end sm:justify-between sm:gap-14">
          <div><span className="font-display text-[2rem] font-medium leading-none tracking-[0.015em] text-[var(--ns-accent)] sm:text-[2.25rem]">Lector</span><p className="m-0 mt-3 max-w-[34ch] font-sans text-[0.8rem] leading-[1.55] text-[var(--footnote)] sm:text-[0.85rem]">A quiet, offline-first home for the books you read.</p></div>
          <nav aria-label="Footer" className="flex max-w-[620px] flex-wrap gap-x-5 gap-y-2 font-sans text-[0.8rem] text-[var(--muted-foreground)] sm:gap-x-7 sm:gap-y-3 sm:text-[0.85rem]"><a href="/privacy" className="inline-flex min-h-11 items-center transition-colors hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-[var(--ns-accent)]">Privacy Policy</a><a href="/terms" className="inline-flex min-h-11 items-center transition-colors hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-[var(--ns-accent)]">Terms of Service</a><a href="#landing-formats-heading" className="inline-flex min-h-11 items-center transition-colors hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-[var(--ns-accent)]">Supported Formats</a><a href="mailto:hello@lector.app" className="inline-flex min-h-11 items-center transition-colors hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-[var(--ns-accent)]">Feedback / Contact</a></nav>
        </div>
      </footer>
    </>
  );
}
