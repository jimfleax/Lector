import { motion, useReducedMotion } from "motion/react";
import { Bookmark, ChevronLeft, FileText, List, Moon, MoreHorizontal, Sun } from "lucide-react";
import { type KeyboardEvent, useCallback, useRef, useState } from "react";
import { getReaderThemeCssVars, type ReaderThemeId } from "../reader/reader-themes.js";
import { NEO_SWISS_EASE } from "../components/ui/motion-primitives.js";

type ShowcaseFormat = "epub" | "pdf" | "txt" | "html";
type FormatMeta = { label: string; title: string; progress: number; readout: string };

const FORMAT_META: Readonly<Record<ShowcaseFormat, FormatMeta>> = {
  epub: { label: "EPUB", title: "The Art of Noticing", progress: 0.72, readout: "Chapter 4 · Aa 16px" },
  pdf: { label: "PDF", title: "Field Notes on Architecture", progress: 0.38, readout: "Page 12 of 48" },
  txt: { label: "TXT", title: "Notes on Reading", progress: 0.62, readout: "Line 42 · Plain text" },
  html: { label: "HTML", title: "A Small Guide to Attention", progress: 0.24, readout: "Article · Web document" },
};

const SURFACES: ReadonlyArray<{ id: ReaderThemeId; label: string; color: string }> = [
  { id: "warm-paper", label: "Warm Paper", color: "#F7F4EE" },
  { id: "sepia-paper", label: "Sepia", color: "#F4ECD8" },
  { id: "soft-sage", label: "Soft Sage", color: "#E6EDE4" },
  { id: "matte-charcoal", label: "Matte Charcoal", color: "#1A1B1E" },
];

export function LandingFormatsSection() {
  const reducedMotion = useReducedMotion() === true;
  const [activeFormat, setActiveFormat] = useState<ShowcaseFormat>("epub");
  const [activeTheme, setActiveTheme] = useState<ReaderThemeId>("warm-paper");
  const formatRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const meta = FORMAT_META[activeFormat];
  const themeVars = getReaderThemeCssVars(activeTheme);
  const formats = Object.keys(FORMAT_META) as ShowcaseFormat[];

  const handleFormatKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
      let nextIndex: number | null = null;
      if (event.key === "ArrowRight") nextIndex = (index + 1) % formats.length;
      if (event.key === "ArrowLeft") nextIndex = (index - 1 + formats.length) % formats.length;
      if (event.key === "Home") nextIndex = 0;
      if (event.key === "End") nextIndex = formats.length - 1;
      if (nextIndex === null) return;
      event.preventDefault();
      const nextFormat = formats[nextIndex];
      if (nextFormat) {
        setActiveFormat(nextFormat);
        formatRefs.current[nextIndex]?.focus();
      }
    },
    [formats],
  );

  return (
    <section aria-labelledby="landing-formats-heading" className="relative w-full border-t border-black/5 bg-[#FAF9F6] px-[clamp(1rem,5vw,2.5rem)] py-20 dark:border-white/10 dark:bg-[var(--surface-soft)] sm:py-28 lg:py-32">
      <motion.div initial={reducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 16 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.2 }} transition={reducedMotion ? { duration: 0 } : { duration: 0.52, ease: NEO_SWISS_EASE }} className="mx-auto grid w-full max-w-6xl grid-cols-1 items-center gap-12 lg:grid-cols-12 lg:gap-16">
        <div className="flex min-w-0 flex-col items-start lg:col-span-5">
          <h2 id="landing-formats-heading" className="m-0 mt-4 max-w-[14ch] text-balance font-display text-[clamp(2.25rem,4.5vw,3.8rem)] font-normal leading-[1.03] tracking-[-0.03em] text-[var(--foreground)]">One calm desk, built for each format.</h2>
          <p className="m-0 mt-5 max-w-md font-sans text-[1rem] leading-[1.7] text-[var(--muted-foreground)]">The same quiet workspace for every book—while EPUB reflows, PDF holds its page, and plain text stays effortless.</p>

          <div className="mt-9 w-full max-w-md"><p className="m-0 font-sans text-[0.68rem] font-medium uppercase tracking-[0.12em] text-[var(--muted-foreground)]">Format</p><div role="tablist" aria-label="Reading formats" className="no-scrollbar mt-3 flex items-center gap-1 overflow-x-auto border-b border-black/10 dark:border-white/10">{formats.map((format, index) => { const active = format === activeFormat; return <button key={format} id={`landing-format-tab-${format}`} ref={(element) => { formatRefs.current[index] = element; }} type="button" role="tab" aria-selected={active} aria-controls="landing-format-reader" tabIndex={active ? 0 : -1} onClick={() => setActiveFormat(format)} onKeyDown={(event) => handleFormatKeyDown(event, index)} className={`relative min-h-11 min-w-11 shrink-0 px-2 font-sans text-[0.75rem] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2E5E73] ${active ? "text-[#2E5E73] dark:text-[var(--ns-accent)]" : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]"}`}>{active && <motion.span layoutId="landing-format-indicator" className="absolute inset-x-2 bottom-[-1px] h-px bg-[#2E5E73] dark:bg-[var(--ns-accent)]" transition={{ type: "spring", stiffness: 460, damping: 38 }} />}{FORMAT_META[format].label}</button>; })}</div></div>

          <div className="mt-7 w-full max-w-md"><p className="m-0 font-sans text-[0.68rem] font-medium uppercase tracking-[0.12em] text-[var(--muted-foreground)]">Surface</p><div role="group" aria-label="Reader surfaces" className="mt-3 flex flex-wrap gap-2 sm:gap-4">{SURFACES.map((surface) => { const active = surface.id === activeTheme; return <button key={surface.id} type="button" aria-label={surface.label} aria-pressed={active} onClick={() => setActiveTheme(surface.id)} className="group flex min-h-11 min-w-[3.75rem] flex-col items-center justify-center gap-1.5 rounded-[8px] px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2E5E73]"><span className={`flex size-7 items-center justify-center rounded-full transition-shadow duration-200 ${active ? "ring-2 ring-[#2E5E73] ring-offset-2 ring-offset-[#FAF9F6] dark:ring-[var(--ns-accent)] dark:ring-offset-[var(--surface-soft)]" : "ring-1 ring-black/10 group-hover:ring-black/25 dark:ring-white/15"}`} style={{ backgroundColor: surface.color }}>{active && <span className={`size-1.5 rounded-full ${surface.id === "matte-charcoal" ? "bg-white" : "bg-[#2E5E73]"}`} />}</span><span className="font-sans text-[0.62rem] text-[var(--muted-foreground)]">{surface.label}</span></button>; })}</div></div>

          <p className="m-0 mt-10 max-w-md font-sans text-[0.7rem] leading-[1.55] text-[var(--footnote)]">Also supports DRM-free DOCX, RTF, FB2, MOBI, and AZW3. DRM-protected files and scanned-PDF OCR aren&apos;t supported.</p>
        </div>

        <div id="landing-format-reader" className="min-w-0 lg:col-span-7" role="tabpanel" aria-labelledby={`landing-format-tab-${activeFormat}`}><ReaderDesk format={activeFormat} theme={activeTheme} themeVars={themeVars} meta={meta} /></div>
      </motion.div>
    </section>
  );
}

function ReaderDesk({ format, theme, themeVars, meta }: { format: ShowcaseFormat; theme: ReaderThemeId; themeVars: ReturnType<typeof getReaderThemeCssVars>; meta: FormatMeta }) {
  const surfaceLabel = SURFACES.find((surface) => surface.id === theme)?.label ?? "Reader surface";
  return <div className="h-[clamp(360px,92vw,460px)] overflow-hidden rounded-2xl border border-black/5 bg-[var(--reader-canvas)] shadow-[0_12px_40px_rgba(15,23,42,0.06)] dark:border-white/10 lg:h-[460px]" data-reader-theme={theme} role="img" aria-label={`${meta.label} reader preview for ${meta.title} on ${surfaceLabel}`} style={themeVars}><div aria-hidden="true" className="flex h-full min-h-0 flex-col text-[var(--reader-ink)]"><header data-slot="reader-top-bar" className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-[var(--reader-border)] bg-[var(--reader-canvas)] px-4 text-[var(--reader-muted)]"><div className="flex min-w-0 items-center gap-2"><ChevronLeft className="size-4 shrink-0" strokeWidth={1.5} /><span className="truncate font-sans text-[0.75rem] text-[var(--reader-ink)]">{meta.title}</span></div><div className="flex shrink-0 items-center gap-3"><List className="size-4" strokeWidth={1.45} /><Sun className="size-4" strokeWidth={1.45} /><Moon className="hidden size-4" strokeWidth={1.45} /><MoreHorizontal className="size-4" strokeWidth={1.45} /><Bookmark className="size-4" strokeWidth={1.45} /></div></header><div className="min-h-0 flex-1 overflow-hidden px-4 py-5 sm:px-8 lg:px-12"><FormatDocument format={format} /></div><footer data-slot="reader-bottom-bar" className="flex h-11 shrink-0 items-center gap-3 border-t border-[var(--reader-border)] bg-[var(--reader-canvas)] px-4 font-sans text-[0.68rem] text-[var(--reader-muted)]"><span className="min-w-0 truncate">{meta.readout} · {surfaceLabel}</span><span className="h-px min-w-12 flex-1 overflow-hidden bg-[var(--reader-surface)]"><span className="block h-full bg-[var(--reader-accent)]" style={{ width: `${meta.progress * 100}%` }} /></span><span className="shrink-0 tabular-nums">{Math.round(meta.progress * 100)}%</span></footer></div></div>;
}

function FormatDocument({ format }: { format: ShowcaseFormat }) {
  if (format === "pdf") return <PdfDocument />;
  if (format === "txt") return <TxtDocument />;
  if (format === "html") return <HtmlDocument />;
  return <EpubDocument />;
}

function EpubDocument() { return <article className="mx-auto max-w-[560px] font-display text-[clamp(1.05rem,1.8vw,1.35rem)] leading-[1.7] text-[var(--reader-ink)]"><p className="m-0 font-sans text-[0.62rem] uppercase tracking-[0.12em] text-[var(--reader-muted)]">Chapter 4</p><h3 className="m-0 mt-5 font-display text-[clamp(1.5rem,2.8vw,2.1rem)] font-normal leading-tight">The Art of Noticing</h3><p className="m-0 mt-5">Attention is a form of welcome. It asks us to stay long enough for the ordinary world to become particular again.</p><p className="m-0 mt-4"><mark className="rounded-[3px] bg-[var(--reader-accent-soft)] px-1">A quiet mind does not empty itself; it makes room for what is already there.</mark></p><p className="m-0 mt-4">The smallest details gather slowly, then change the shape of an entire afternoon.</p></article>; }

function PdfDocument() { return <div className="flex h-full min-w-0 items-center justify-center overflow-hidden rounded-[10px] bg-[var(--reader-surface)] p-4"><article className="relative aspect-[0.72] h-full max-h-[330px] min-w-0 overflow-hidden bg-white px-5 py-5 text-[#27313d] shadow-[0_6px_18px_rgba(24,34,53,0.12)]"><div className="flex min-w-0 items-baseline justify-between gap-2 border-b border-[#27313d]/12 pb-2 font-sans text-[0.43rem] leading-tight text-[#6d7884]"><span className="min-w-0 truncate">FIELD NOTES ON ARCHITECTURE</span><span className="shrink-0">12</span></div><div className="mt-5 flex h-20 items-center justify-center bg-[#d8e0e7] text-center text-[0.46rem] uppercase leading-tight tracking-[0.1em] text-[#6d7884]">Plate 03 · elevation study</div><h3 className="m-0 mt-4 break-words font-serif text-[0.9rem] font-medium leading-tight">A fixed page keeps its shape.</h3><p className="m-0 mt-2 break-words font-sans text-[0.52rem] leading-[1.45] text-[#6d7884]">Columns, images, margins, and page breaks remain where the author placed them.</p><div className="mt-4 grid grid-cols-2 gap-3 border-t border-[#27313d]/12 pt-3 font-sans text-[0.43rem] leading-[1.35] text-[#6d7884]"><span className="min-w-0 break-words">North elevation<br />Stone · 1924</span><span className="min-w-0 break-words">Plate 12<br />Scale 1:200</span></div><span className="absolute bottom-3 left-5 right-5 font-sans text-[0.42rem] text-[#6d7884]">12</span></article></div>; }

function TxtDocument() { return <article className="mx-auto max-w-[560px] font-mono text-[0.78rem] leading-[1.7] text-[var(--reader-ink)]"><p className="m-0 text-[0.6rem] text-[var(--reader-muted)]">01 NOTES_ON_READING.TXT</p><div className="mt-6 grid grid-cols-[2rem_1fr] gap-x-4"><span className="text-right text-[var(--reader-muted)]">02<br />03<br />04<br />05<br />06<br />07</span><p className="m-0">A plain text file keeps the words<br />simple and readable.<br /><br />The page stays out of the way,<br />so the thought can do the work.</p></div></article>; }

function HtmlDocument() { return <article className="mx-auto max-w-[560px] text-[var(--reader-ink)]"><p className="m-0 font-sans text-[0.62rem] uppercase tracking-[0.12em] text-[var(--reader-muted)]">HTML · essay</p><h3 className="m-0 mt-5 font-display text-[clamp(1.55rem,3vw,2.25rem)] font-normal leading-tight">A Small Guide to Attention</h3><p className="m-0 mt-4 font-sans text-[0.82rem] leading-[1.7] text-[var(--reader-ink)]">A web document can still feel like a page. Headings, links, lists, and semantic structure remain quiet inside the same focused reading surface.</p><blockquote className="m-0 mt-5 border-l border-[var(--reader-accent)] pl-4 font-display text-[1.05rem] italic leading-[1.55] text-[var(--reader-muted)]">Read slowly enough to notice the sentence becoming yours.</blockquote></article>; }
