import { animate, motion, useReducedMotion } from "motion/react";
import type * as React from "react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils.js";

const NEO_SWISS_EASE = [0.22, 1, 0.36, 1] as const;

type RevealProps = React.ComponentProps<typeof motion.div> & {
  readonly delay?: number;
  readonly duration?: number;
  readonly yOffset?: number;
};

function Reveal({
  className,
  children,
  delay = 0,
  duration = 0.34,
  yOffset = 8,
  ...props
}: RevealProps) {
  const reducedMotion = useReducedMotion();

  return (
    <motion.div
      data-slot="reveal"
      initial={reducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: yOffset }}
      animate={{ opacity: 1, y: 0 }}
      transition={reducedMotion ? { duration: 0 } : { duration, delay, ease: NEO_SWISS_EASE }}
      className={className}
      {...props}
    >
      {children}
    </motion.div>
  );
}

type StaggerListProps = React.ComponentProps<typeof motion.div> & {
  readonly staggerDelay?: number;
};

function StaggerList({ className, children, staggerDelay = 0.04, ...props }: StaggerListProps) {
  const reducedMotion = useReducedMotion();

  return (
    <motion.div
      data-slot="stagger-list"
      initial="hidden"
      animate="visible"
      variants={{
        hidden: {},
        visible: {
          transition: reducedMotion ? { staggerChildren: 0 } : { staggerChildren: staggerDelay },
        },
      }}
      className={className}
      {...props}
    >
      {children}
    </motion.div>
  );
}

function StaggerItem({ className, children, ...props }: React.ComponentProps<typeof motion.div>) {
  const reducedMotion = useReducedMotion();

  return (
    <motion.div
      data-slot="stagger-item"
      variants={{
        hidden: reducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 8 },
        visible: {
          opacity: 1,
          y: 0,
          transition: reducedMotion ? { duration: 0 } : { duration: 0.34, ease: NEO_SWISS_EASE },
        },
      }}
      className={className}
      {...props}
    >
      {children}
    </motion.div>
  );
}

type CountUpProps = {
  readonly value: number;
  readonly duration?: number;
  readonly decimals?: number;
  readonly prefix?: string;
  readonly suffix?: string;
  readonly className?: string;
};

function CountUp({
  value,
  duration = 0.45,
  decimals = 0,
  prefix = "",
  suffix = "",
  className,
}: CountUpProps) {
  const reducedMotion = useReducedMotion();
  const [displayValue, setDisplayValue] = useState(value);
  const previousRef = useRef(value);

  useEffect(() => {
    if (reducedMotion || previousRef.current === value) {
      previousRef.current = value;
      setDisplayValue(value);
      return;
    }

    const controls = animate(previousRef.current, value, {
      duration,
      ease: NEO_SWISS_EASE,
      onUpdate: (latest) => {
        setDisplayValue(latest);
      },
    });
    previousRef.current = value;

    return () => {
      controls.stop();
    };
  }, [value, duration, reducedMotion]);

  const formatted =
    decimals > 0
      ? displayValue.toFixed(decimals)
      : Math.round(displayValue).toLocaleString("en-US");

  return (
    <span data-slot="count-up" className={cn("tabular-nums", className)}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}

export { Reveal, StaggerList, StaggerItem, CountUp, NEO_SWISS_EASE };
