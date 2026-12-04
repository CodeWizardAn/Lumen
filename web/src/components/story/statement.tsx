"use client";

import { motion, useMotionTemplate, useReducedMotion, useScroll, useTransform, type MotionValue } from "motion/react";
import { useRef } from "react";

const WORDS: { t: string; c?: string }[] = [
  { t: "It" }, { t: "sees", c: "#ff8a7a" }, { t: "what" }, { t: "you" }, { t: "see." },
  { t: "It" }, { t: "speaks", c: "#b99bff" }, { t: "how" }, { t: "you" }, { t: "speak." },
  { t: "It" }, { t: "does", c: "#6fe3b4" }, { t: "what" }, { t: "you" }, { t: "ask." },
];

function Word({ word, index, progress, still }: { word: (typeof WORDS)[number]; index: number; progress: MotionValue<number>; still: boolean }) {
  const start = (index / WORDS.length) * 0.78;
  const opacity = useTransform(progress, [start, start + 0.09], [0.13, 1]);
  const y = useTransform(progress, [start, start + 0.09], [16, 0]);
  const blur = useTransform(progress, [start, start + 0.09], [7, 0]);
  const filter = useMotionTemplate`blur(${blur}px)`;

  return (
    <motion.span style={still ? undefined : { opacity, y, filter }} className="inline-block" >
      <span style={{ color: word.c }}>{word.t}</span>
    </motion.span>
  );
}

export function Statement() {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end end"] });

  return (
    <div ref={ref} className={reduce ? "relative" : "relative h-[260vh]"}>
      <div className={reduce ? "grid place-items-center px-6 py-32" : "sticky top-0 grid h-screen place-items-center px-6"}>
        <p className="mx-auto flex max-w-[1180px] flex-wrap justify-center gap-x-[0.32em] text-center font-display text-[clamp(2.4rem,6.4vw,6.2rem)] font-semibold leading-[1.04] tracking-[-0.035em] text-white">
          {WORDS.map((w, i) => (
            <Word key={i} word={w} index={i} progress={scrollYProgress} still={!!reduce} />
          ))}
        </p>
      </div>
    </div>
  );
}
