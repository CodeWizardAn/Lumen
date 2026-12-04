"use client";

import { motion } from "motion/react";
import { cn } from "@/lib/utils";

export function SplitHeading({ text, className, delay = 0 }: { text: string; className?: string; delay?: number }) {
  const words = text.split(" ");
  return (
    <h2 aria-label={text} className={cn("flex flex-wrap justify-center gap-x-[0.28em]", className)}>
      {words.map((word, i) => (
        <span key={i} aria-hidden="true" className="-mb-[0.2em] -mt-[0.1em] inline-block overflow-hidden pb-[0.2em] pt-[0.1em] align-bottom">
          <motion.span
            initial={{ y: "115%", rotate: 5, filter: "blur(6px)" }}
            whileInView={{ y: "0%", rotate: 0, filter: "blur(0px)" }}
            viewport={{ once: true, margin: "-12% 0px" }}
            transition={{ type: "spring", stiffness: 160, damping: 22, delay: delay + i * 0.07 }}
            className="inline-block origin-bottom-left"
          >
            {word}
          </motion.span>
        </span>
      ))}
    </h2>
  );
}
