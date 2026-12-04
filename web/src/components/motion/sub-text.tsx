"use client";

import { useInView } from "motion/react";
import { useRef } from "react";
import { TextEffect } from "@/components/ui/text-effect";

export function SubText({ children, className, delay = 0.3 }: { children: string; className?: string; delay?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, margin: "-10% 0px" });
  return (
    <div ref={ref}>
      <TextEffect as="p" per="word" preset="fade-in-blur" trigger={inView} delay={delay} speedReveal={1.4} className={className}>
        {children}
      </TextEffect>
    </div>
  );
}
