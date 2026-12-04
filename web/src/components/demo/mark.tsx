"use client";

import { motion } from "motion/react";

const SHAPES = {
  circle: "M52 4 C82 1 98 12 97 22 C96 34 70 38 48 37 C22 36 3 28 4 17 C5 6 30 2 60 5",
  underline: "M2 31 C26 35 62 27 98 32",
} as const;

interface MarkProps {
  kind: "circle" | "underline" | "highlight";
  on: boolean;
  delay?: number;
  children: React.ReactNode;
}

export function Mark({ kind, on, delay = 0, children }: MarkProps) {
  const timing = on ? { duration: 0.6, delay, ease: [0.22, 1, 0.36, 1] as const } : { duration: 0.2 };

  return (
    <span className="relative inline-block">
      {kind === "highlight" ? (
        <motion.span
          aria-hidden="true"
          initial={false}
          animate={{ scaleX: on ? 1 : 0 }}
          transition={timing}
          className="absolute -inset-x-1 inset-y-[0.05em] origin-left rounded-md bg-[#ffc83d]/60 mix-blend-multiply"
        />
      ) : (
        <svg
          aria-hidden="true"
          viewBox="0 0 100 40"
          preserveAspectRatio="none"
          className="pointer-events-none absolute left-[-0.75rem] top-[-0.6rem] h-[calc(100%+1.2rem)] w-[calc(100%+1.5rem)] overflow-visible"
        >
          {[{ w: 6, c: "rgba(29,29,31,0.3)" }, { w: 3.6, c: "#ffc83d" }].map(({ w, c }) => (
            <motion.path
              key={w}
              d={SHAPES[kind]}
              fill="none"
              stroke={c}
              strokeWidth={w}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              initial={false}
              animate={{ pathLength: on ? 1 : 0, opacity: on ? 1 : 0 }}
              transition={{ ...timing, opacity: { duration: 0.05, delay: on ? delay : 0.2 } }}
            />
          ))}
        </svg>
      )}
      <span className="relative">{children}</span>
    </span>
  );
}

export function Note({ on, delay = 0, className, children }: { on: boolean; delay?: number; className?: string; children: React.ReactNode }) {
  return (
    <motion.span
      initial={false}
      animate={{ opacity: on ? 1 : 0, y: on ? 0 : 6, rotate: -2 }}
      transition={{ duration: 0.4, delay: on ? delay : 0 }}
      className={`absolute font-[family-name:var(--font-caveat)] leading-none ${className ?? ""}`}
    >
      {children}
    </motion.span>
  );
}
