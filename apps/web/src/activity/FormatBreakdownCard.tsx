import type { ActivityFormatBreakdownItem } from "@lector/contracts";
import { AlignLeft, BookOpen, FileText, Globe } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { NEO_SWISS_EASE } from "../components/ui/motion-primitives.js";
import { cn } from "../lib/utils.js";
import { type FormatShareItem, computeFormatShares, formatDurationMs } from "./progress-helpers.js";

function FormatIcon({ format }: { readonly format: string }) {
  const key = format.toLowerCase();
  if (key === "epub") {
    return <BookOpen className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />;
  }
  if (key === "pdf") {
    return <FileText className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />;
  }
  if (key === "html") {
    return <Globe className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />;
  }
  return <AlignLeft className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />;
}

interface DonutTooltipProps {
  readonly active?: boolean;
  readonly payload?: ReadonlyArray<{
    readonly payload?: FormatShareItem;
  }>;
}

function FormatTooltip({ active, payload }: DonutTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }
  const item = payload[0]?.payload;
  if (!item) {
    return null;
  }
  return (
    <div
      className="lector-popover-surface rounded-[12px] px-3 py-2 font-sans text-[0.8125rem] text-[var(--popover-foreground)]"
      style={{ backgroundColor: "var(--popover)", borderColor: "var(--border)" }}
    >
      <p className="m-0 font-medium uppercase tracking-wide text-[var(--foreground)]">
        {item.format}
      </p>
      <p className="m-0 mt-0.5 text-[var(--muted-foreground)] tabular-nums">
        {formatDurationMs(item.durationMs)} ({item.sharePercent}%)
      </p>
    </div>
  );
}

export interface FormatBreakdownCardProps {
  readonly items: readonly ActivityFormatBreakdownItem[];
  readonly totalDurationMs: number;
}

export function FormatBreakdownCard({ items, totalDurationMs }: FormatBreakdownCardProps) {
  const reducedMotion = useReducedMotion();
  const [isClient, setIsClient] = useState(false);
  const [activeFormat, setActiveFormat] = useState<string | null>(null);

  useEffect(() => {
    setIsClient(true);
  }, []);

  const shares = useMemo(() => computeFormatShares(items), [items]);
  const isSingleFormat = shares.length === 1;
  const focusedItem = activeFormat
    ? (shares.find((item) => item.format === activeFormat) ?? null)
    : null;

  const centerDuration = focusedItem ? focusedItem.durationMs : totalDurationMs;
  const centerLabel = focusedItem ? focusedItem.format.toUpperCase() : "Active time";

  return (
    <section
      aria-label="Reading by format"
      className="flex h-full flex-col gap-5 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:rounded-[20px] sm:p-8"
    >
      <div>
        <h3 className="m-0 font-sans text-[0.9375rem] font-medium text-[var(--foreground)]">
          By format
        </h3>
        <p className="m-0 mt-0.5 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
          Share of your active reading time
        </p>
      </div>

      {isSingleFormat && shares[0] ? (
        <div className="flex flex-1 flex-col justify-center gap-4 py-2">
          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-center gap-2 font-sans text-[0.875rem] font-medium uppercase tracking-wide text-[var(--foreground)]">
              <FormatIcon format={shares[0].format} />
              <span>{shares[0].format}</span>
            </div>
            <span
              className="text-[1.75rem] font-normal leading-none text-[var(--foreground)] tabular-nums"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {formatDurationMs(shares[0].durationMs)}
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--background)]">
            <motion.div
              className="h-full w-full rounded-full"
              style={{ backgroundColor: "var(--chart-1)", transformOrigin: "left" }}
              initial={reducedMotion ? { scaleX: 1 } : { scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={reducedMotion ? { duration: 0 } : { duration: 0.45, ease: NEO_SWISS_EASE }}
            />
          </div>
          <p className="m-0 font-sans text-[0.8125rem] text-[var(--muted-foreground)] tabular-nums">
            100% of your reading ({shares[0].pagesRead}{" "}
            {shares[0].pagesRead === 1 ? "page" : "pages"} across {shares[0].sessionCount}{" "}
            {shares[0].sessionCount === 1 ? "sitting" : "sittings"})
          </p>
        </div>
      ) : (
        <div className="flex flex-1 flex-col gap-5">
          {isClient ? (
            <div className="relative mx-auto h-[176px] w-[176px]">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={[...shares]}
                    dataKey="durationMs"
                    nameKey="format"
                    cx="50%"
                    cy="50%"
                    innerRadius="68%"
                    outerRadius="90%"
                    paddingAngle={3}
                    cornerRadius={5}
                    stroke="none"
                    isAnimationActive={!reducedMotion}
                    onMouseEnter={(_entry, index) => {
                      const hovered = shares[index];
                      if (hovered) setActiveFormat(hovered.format);
                    }}
                    onMouseLeave={() => setActiveFormat(null)}
                  >
                    {shares.map((item) => (
                      <Cell
                        key={item.format}
                        fill={item.color}
                        opacity={
                          activeFormat === null || activeFormat === item.format ? 1 : 0.35
                        }
                      />
                    ))}
                  </Pie>
                  <Tooltip content={<FormatTooltip />} />
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                <span
                  className="text-[1.45rem] font-normal leading-none text-[var(--foreground)] tabular-nums"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  {formatDurationMs(centerDuration)}
                </span>
                <span className="mt-1 font-sans text-[0.7rem] text-[var(--muted-foreground)]">
                  {centerLabel}
                </span>
              </div>
            </div>
          ) : (
            <div
              aria-hidden="true"
              className="flex h-3 w-full gap-1 overflow-hidden rounded-full bg-[var(--background)]"
            >
              {shares.map((item) => (
                <div
                  key={item.format}
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.max(4, item.sharePercent)}%`,
                    backgroundColor: item.color,
                  }}
                />
              ))}
            </div>
          )}

          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {shares.map((item) => {
              const isHighlighted = activeFormat === item.format;
              return (
                <li
                  key={item.format}
                  onMouseEnter={() => setActiveFormat(item.format)}
                  onMouseLeave={() => setActiveFormat(null)}
                  className={cn(
                    "flex items-center justify-between gap-3 rounded-[10px] px-2.5 py-2 transition-colors duration-150",
                    isHighlighted ? "bg-[var(--surface-hover)]" : "hover:bg-[var(--surface-hover)]",
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: item.color }}
                    />
                    <span className="flex items-center gap-1.5 font-sans text-[0.8125rem] font-medium uppercase tracking-wide text-[var(--foreground)]">
                      <FormatIcon format={item.format} />
                      {item.format}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-baseline gap-2.5 font-sans tabular-nums">
                    <span className="text-[0.8125rem] font-medium text-[var(--foreground)]">
                      {formatDurationMs(item.durationMs)}
                    </span>
                    <span className="w-8 text-right text-[0.75rem] text-[var(--muted-foreground)]">
                      {item.sharePercent}%
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
