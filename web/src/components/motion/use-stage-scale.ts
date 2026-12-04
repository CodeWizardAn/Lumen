"use client";

import { useScroll, useReducedMotion, useTransform } from "motion/react";
import { useRef } from "react";

/** A stage settles in (grows from 94%, rises into place) as it scrolls into view. */
export function useStageScale() {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "start 0.3"] });
  const scale = useTransform(scrollYProgress, [0, 1], [0.94, 1]);
  const y = useTransform(scrollYProgress, [0, 1], [48, 0]);
  const style = reduce ? undefined : { scale, y, transformOrigin: "50% 0%" };
  return [ref, style] as const;
}
