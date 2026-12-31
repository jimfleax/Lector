import { motion, useReducedMotion } from "motion/react";
import { Archive, Check, Cloud, Download, FileJson, FileText, Monitor, ShieldCheck, Trash2 } from "lucide-react";
import { NEO_SWISS_EASE } from "../components/ui/motion-primitives.js";

export function LandingPortabilitySection() {
  const reducedMotion = useReducedMotion() === true;

  return (
    <section aria-labelledby="landing-portability-heading" className="relative w-full border-t border-[var(--border)] bg-white px-5 py-20 sm:px-10 sm:py-28 lg:py-32 dark:bg-[var(--background)]">
      <motion.div
        initial={reducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 16 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.2 }}
        transition={reducedMotion ? { duration: 0 } : { duration: 0.52, ease: NEO_SWISS_EASE }}
        className="mx-auto flex w-full max-w-[1120px] flex-col gap-10 sm:gap-12"
      >
        <div className="max-w-[760px]">
          <h2 id="landing-portability-heading" className="m-0 text-balance font-display text-[clamp(2.05rem,4vw,3.45rem)] font-normal leading-[1.05] tracking-[-0.025em] text-[var(--foreground)]">No lock-in. Treated like real data from day one.</h2>
          <p className="m-0 mt-5 max-w-[58ch] font-sans text-[clamp(0.95rem,1.3vw,1.05rem)] leading-[1.65] text-[var(--muted-foreground)]">Your reading life should remain useful even if Lector is not the tool you use forever.</p>
        </div>

        <div className="grid border-y border-[var(--border)] lg:grid-cols-2 lg:divide-x lg:divide-[var(--border)]">
          <PortabilityColumn icon={<Archive className="size-5" strokeWidth={1.6} />} title="Export & exit on your terms">
            <p className="m-0 max-w-[42ch] font-sans text-[0.92rem] leading-[1.65] text-[var(--muted-foreground)]">Export every Lector-generated record in one ZIP whenever you want to leave or make a local copy.</p>
            <ExportPreview reducedMotion={reducedMotion} />
            <div className="mt-auto flex flex-col gap-2 font-sans text-[0.72rem] leading-[1.5] text-[var(--muted-foreground)]">
              <TrustRow icon={<ShieldCheck className="size-4" strokeWidth={1.6} />} text="Daily automated backups, with no surprise database wipes." />
              <TrustRow icon={<Trash2 className="size-4" strokeWidth={1.6} />} text="Delete your account fully: tokens are revoked, and Drive files require a separate confirmation." />
            </div>
          </PortabilityColumn>

          <PortabilityColumn icon={<Monitor className="size-5" strokeWidth={1.6} />} title="Web first, Desktop next" right>
            <p className="m-0 max-w-[42ch] font-sans text-[0.92rem] leading-[1.65] text-[var(--muted-foreground)]">Read on the web today. Install Lector to your home screen for quick, offline-friendly access.</p>
            <RoadmapPreview reducedMotion={reducedMotion} />
            <div className="mt-auto flex items-center gap-2 font-sans text-[0.72rem] leading-[1.5] text-[var(--muted-foreground)]"><Check className="size-4 shrink-0 text-[var(--ns-accent)]" strokeWidth={2} /><span>A native local-first app for Windows, macOS, and Linux follows once the shared reading core matures.</span></div>
          </PortabilityColumn>
        </div>
      </motion.div>
    </section>
  );
}

function PortabilityColumn({ icon, title, right = false, children }: { icon: React.ReactNode; title: string; right?: boolean; children: React.ReactNode }) {
  return <article className={`flex min-h-[510px] flex-col gap-6 py-8 sm:min-h-[540px] sm:py-10 lg:px-10 lg:first:pl-0 lg:last:pr-0 ${right ? "border-t border-[var(--border)] lg:border-t-0" : ""}`}><span className="flex size-10 items-center justify-center rounded-[10px] bg-[var(--background)] text-[var(--ns-accent)]">{icon}</span><h3 className="m-0 max-w-[18ch] font-display text-[clamp(1.65rem,2.8vw,2.25rem)] font-normal leading-[1.1] tracking-[-0.02em] text-[var(--foreground)]">{title}</h3>{children}</article>;
}

function ExportPreview({ reducedMotion }: { reducedMotion: boolean }) {
  return <div className="rounded-[11px] border border-[var(--border)] bg-[var(--background)] p-3.5" aria-label="Lector export preview"><div className="flex items-center justify-between border-b border-[var(--border)] pb-3 font-sans text-[0.68rem]"><span className="flex items-center gap-2 font-medium text-[var(--foreground)]"><Archive className="size-3.5 text-[var(--ns-accent)]" strokeWidth={1.6} />lector-export.zip</span><span className="flex items-center gap-1 text-[var(--ns-accent)]"><Download className="size-3" strokeWidth={1.7} />ZIP</span></div><div className="mt-3 flex flex-col gap-2 font-sans text-[0.67rem] text-[var(--muted-foreground)]"><ExportFile icon={<FileText className="size-3.5" />} name="notes/" detail="Markdown + HTML" /><ExportFile icon={<FileJson className="size-3.5" />} name="records.json" detail="highlights + progress" /><ExportFile icon={<FileText className="size-3.5" />} name="reading-stats.csv" detail="sessions + pace" /></div><motion.p animate={reducedMotion ? { opacity: 1 } : { opacity: [0.55, 1, 0.55] }} transition={reducedMotion ? { duration: 0 } : { duration: 3.2, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" }} className="m-0 mt-3 border-t border-[var(--border)] pt-2 font-sans text-[0.62rem] text-[var(--footnote)]">Last backup · today at 03:00</motion.p></div>;
}

function ExportFile({ icon, name, detail }: { icon: React.ReactNode; name: string; detail: string }) { return <div className="flex items-center gap-2"><span className="text-[var(--ns-accent)]">{icon}</span><span className="font-mono text-[0.63rem] text-[var(--foreground)]">{name}</span><span className="ml-auto text-[var(--footnote)]">{detail}</span></div>; }

function TrustRow({ icon, text }: { icon: React.ReactNode; text: string }) { return <div className="flex items-start gap-2"><span className="mt-0.5 shrink-0 text-[var(--ns-accent)]">{icon}</span><span>{text}</span></div>; }

function RoadmapPreview({ reducedMotion }: { reducedMotion: boolean }) {
  return <div className="relative rounded-[11px] border border-[var(--border)] bg-[var(--background)] p-3.5" aria-label="Web first desktop roadmap"><div className="flex items-center gap-2 border-b border-[var(--border)] pb-3 font-sans text-[0.68rem]"><span className="flex size-6 items-center justify-center rounded-[6px] bg-[var(--surface-soft)] text-[var(--ns-accent)]"><Cloud className="size-3.5" strokeWidth={1.6} /></span><span className="font-medium text-[var(--foreground)]">Lector on the web</span><span className="ml-auto rounded-[5px] bg-[var(--surface-soft)] px-1.5 py-0.5 text-[0.58rem] text-[var(--ns-accent)]">Available now</span></div><div className="mt-5 flex items-center gap-3"><div className="flex size-11 shrink-0 items-center justify-center rounded-[9px] border border-[var(--ns-accent)]/35 bg-[var(--surface-soft)] text-[var(--ns-accent)]"><Monitor className="size-5" strokeWidth={1.5} /></div><motion.div animate={reducedMotion ? { opacity: 1 } : { opacity: [0.35, 1, 0.35] }} transition={reducedMotion ? { duration: 0 } : { duration: 2.4, repeat: Number.POSITIVE_INFINITY, ease: "easeInOut" }} className="h-px flex-1 border-t border-dashed border-[var(--ns-accent)]/45" /><div className="flex size-11 shrink-0 items-center justify-center rounded-[9px] border border-dashed border-[var(--border)] text-[var(--muted-foreground)]"><span className="font-mono text-[0.6rem]">NEXT</span></div></div><div className="mt-3 flex flex-wrap items-center justify-between gap-2 font-sans text-[0.6rem] text-[var(--footnote)]"><span>Install to home screen</span><span>Windows · macOS · Linux</span><span className="rounded-[4px] border border-dashed border-[var(--border)] px-1.5 py-0.5 uppercase tracking-[0.08em]">Roadmap · desktop apps</span></div></div>;
}
