import type { AiResponseData, AiTask } from "@lector/contracts";
import { motion, useReducedMotion } from "motion/react";
import { Check, Eye, Highlighter, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { SelectionPopover } from "../annotations/SelectionPopover.js";
import { NEO_SWISS_EASE } from "../components/ui/motion-primitives.js";
import { getReaderThemeCssVars } from "../reader/reader-themes.js";
import { TooltipProvider } from "../components/ui/tooltip.js";

const DEMO_AI_RESPONSE: AiResponseData = {
  requestId: "landing-demo-define",
  task: "define",
  outputText:
    "### Definition\nLasting for a very short time; fleeting.\n\nIn this passage, **tireless striving** suggests an effort that continues without giving up.",
  cacheScope: "shared_public",
  cacheTier: "client_idb",
  cacheHit: true,
  modelId: "verified-free-model",
  providerSlug: "verified-free-provider",
  retentionClass: "safety_only_disclosed",
  remainingDailyForTask: 14,
};

export function LandingAiSection() {
  const reducedMotion = useReducedMotion() === true;
  const [activeTask, setActiveTask] = useState<AiTask>("define");
  const [saved, setSaved] = useState(false);
  const themeVars = useMemo(() => getReaderThemeCssVars("warm-paper"), []);
  const selectTask = (task: AiTask) => setActiveTask(task);
  const lookup = useMemo(() => ({
    // Keep the real reader card open so the landing illustration shows the
    // complete lookup state, not only the compact selection toolbar.
    expanded: true,
    activeTask,
    translateLanguage: "en",
    result: DEMO_AI_RESPONSE,
    error: null,
    loading: false,
    pendingConsent: null,
    acceptedConsentVersion: "landing-demo-v1",
    autoLookup: false,
    onChangeAutoLookup: () => {},
    onSelectTask: selectTask,
    onChangeTranslateLanguage: () => {},
    onConfirmConsent: () => {},
    onCancelConsent: () => {},
    onExpandToPanel: () => {},
    onSaveWordWithDef: () => setSaved(true),
    onCopyOutput: () => {},
    onSpeak: () => {},
  }), [activeTask]);

  return (
    <TooltipProvider>
    <section aria-labelledby="landing-ai-heading" className="relative w-full border-t border-[var(--border)] bg-white px-5 py-20 sm:px-10 sm:py-28 lg:py-32 dark:bg-[var(--background)]">
      <motion.div initial={reducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 16 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.2 }} transition={reducedMotion ? { duration: 0 } : { duration: 0.52, ease: NEO_SWISS_EASE }} className="mx-auto flex w-full max-w-[1120px] flex-col gap-10 sm:gap-12">
        <div className="mx-auto max-w-[720px] text-center"><h2 id="landing-ai-heading" className="m-0 text-balance font-display text-[clamp(2.05rem,4vw,3.45rem)] font-normal leading-[1.05] tracking-[-0.025em] text-[var(--foreground)]">Help when you ask. Blindfolded when you don’t.</h2><p className="m-0 mt-5 font-sans text-[clamp(0.95rem,1.3vw,1.05rem)] leading-[1.65] text-[var(--muted-foreground)]">The same selection popover used in the reader keeps contextual AI close, explicit, and optional.</p></div>
        <div className="grid items-start gap-8 lg:grid-cols-[1.05fr_0.95fr] lg:gap-14">
          <div className="rounded-[16px] bg-[var(--background)] p-5 sm:p-7"><div className="flex items-center justify-between gap-4 border-b border-[var(--border)] pb-4 font-sans text-[0.72rem] text-[var(--muted-foreground)]"><span className="font-medium text-[var(--foreground)]">Gitanjali · Song XXXV</span><span className="flex items-center gap-1.5"><Highlighter className="size-3.5 text-[var(--ns-accent)]" />Selected text</span></div><blockquote className="m-0 py-7 font-display text-[clamp(1.1rem,1.8vw,1.35rem)] leading-[1.75] text-[var(--foreground)]"><span className="block text-[var(--muted-foreground)]">Where the mind is without fear and the head is held high;</span><mark className="rounded-[4px] bg-sky-200/60 px-1 dark:bg-sky-400/20">Where tireless striving stretches its arms towards perfection;</mark><span className="block text-[var(--muted-foreground)]">Where the clear stream of reason has not lost its way.</span></blockquote><div className="flex min-h-[72px] items-center justify-center rounded-[12px] border border-[var(--reader-border)] bg-[#F7F4EE] p-3" style={themeVars}><SelectionPopover selectedText="tireless striving" activeColor="blue" placement="below" themeVars={themeVars} lookup={lookup} showAnnotations showVocabulary onHighlight={() => {}} onAddNote={() => {}} onSaveWord={() => setSaved(true)} onDefine={() => selectTask("define")} onExplain={() => selectTask("explain")} onTranslate={() => selectTask("translate")} onSummarize={() => selectTask("summarize")} /></div><p className="m-0 mt-3 font-sans text-[0.7rem] leading-[1.5] text-[var(--muted-foreground)]">This is the real reader popover. Its compact action bar keeps annotation controls, the AI lookup menu, and Save word in one place.</p>{saved && <p className="m-0 mt-2 flex items-center gap-1.5 font-sans text-[0.72rem] text-[var(--ns-accent)]"><Check className="size-3.5" />Saved to Vocabulary</p>}</div>
          <div className="flex flex-col gap-5 lg:pt-3"><TrustPoint icon={<ShieldCheck />} title="Nothing is sent by default" body="Lector never sends your book or chapter to AI until you explicitly ask for a lookup." /><TrustPoint icon={<Eye />} title="Review the exact context" body="The selected passage and surrounding context are shown before anything is sent." /><TrustPoint icon={<ShieldCheck />} title="Verified no-training policy" body="Requests route only to verified free models with a no-training policy—not a blanket zero-retention promise." /><TrustPoint icon={<Check />} title="No surprise charges" body="If free capacity is busy, the lookup fails cleanly and your reading continues normally." /><p className="m-0 border-t border-[var(--border)] pt-4 font-sans text-[0.7rem] leading-[1.5] text-[var(--footnote)]">Upstream providers may retain limited safety or abuse-prevention logs under their disclosed policies.</p></div>
        </div>
      </motion.div>
    </section>
    </TooltipProvider>
  );
}

function TrustPoint({ icon, title, body }: { icon: ReactNode; title: string; body: string }) {
  return <div className="flex gap-3.5"><span className="flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-[var(--background)] text-[var(--ns-accent)] [&>svg]:size-4 [&>svg]:stroke-[1.6]">{icon}</span><div><h3 className="m-0 font-sans text-[0.86rem] font-medium text-[var(--foreground)]">{title}</h3><p className="m-0 mt-1 font-sans text-[0.8rem] leading-[1.55] text-[var(--muted-foreground)]">{body}</p></div></div>;
}
