"use client";

import { motion, useReducedMotion, useScroll, useTransform } from "motion/react";
import Image from "next/image";
import { useRef } from "react";
import { HotkeyPad } from "@/components/hotkey-pad";
import { RoamingCursors } from "@/components/roaming-cursors";
import { TextLoop } from "@/components/ui/text-loop";

const spring = { type: "spring", stiffness: 300, damping: 30, mass: 0.8 } as const;

export function Hero() {
  const stageRef = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();

  const { scrollYProgress } = useScroll({ target: stageRef, offset: ["start start", "end start"] });
  const imageY = useTransform(scrollYProgress, [0, 1], ["0%", "9%"]);
  const copyY = useTransform(scrollYProgress, [0, 1], [0, -80]);
  const copyOpacity = useTransform(scrollYProgress, [0, 0.75], [1, 0.1]);
  const cursorsY = useTransform(scrollYProgress, [0, 1], [0, -50]);
  const stageScale = useTransform(scrollYProgress, [0, 1], [1, 0.94]);


  return (
    <section className="px-3 pb-6 pt-[4.75rem] sm:px-4 sm:pt-24">
      <motion.div
        ref={stageRef}
        style={reduce ? undefined : { scale: stageScale, transformOrigin: "50% 0%" }}
        className="relative mx-auto aspect-[4/5] w-full max-w-[1400px] overflow-hidden rounded-[32px] bg-[#eef0f4] sm:aspect-[16/11] sm:rounded-[44px] lg:aspect-[1672/941]"
      >
        <motion.div style={reduce ? undefined : { y: imageY, scale: 1.1 }} className="absolute inset-0">
          <motion.div
            animate={reduce ? undefined : { x: [0, -14, 0, 10, 0], y: [0, 7, -4, 5, 0] }}
            transition={{ duration: 26, repeat: Infinity, ease: "easeInOut" }}
            className="absolute inset-0"
          >
            <Image src="/images/hero.png" alt="" fill priority sizes="(min-width: 1400px) 1400px, 100vw" className="object-cover object-bottom" />
          </motion.div>
        </motion.div>


        <motion.div style={reduce ? undefined : { y: copyY, opacity: copyOpacity }} className="relative z-10 flex flex-col items-center px-5 pt-10 text-center sm:pt-14 lg:pt-[4%]">
          <motion.h1
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...spring, delay: 0.1 }}
            className="font-display text-[clamp(2.4rem,6.4vw,5.4rem)] font-semibold leading-[1.02] tracking-[-0.035em] text-ink"
          >
            Hold a key.
            <br />
            Ask your{" "}
            <span className="relative inline-block">
              <motion.span
                aria-hidden="true"
                initial={{ scaleX: 0 }}
                animate={{ scaleX: 1 }}
                transition={{ duration: 0.7, delay: 0.9, ease: [0.22, 1, 0.36, 1] }}
                className="absolute -inset-x-2 inset-y-[0.12em] -z-10 origin-left -rotate-1 rounded-[0.18em] bg-[#ffc83d]/70"
              />
              screen
            </span>
            .
          </motion.h1>

          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...spring, delay: 0.2 }}
            className="mt-4 max-w-[34rem] text-balance text-[clamp(0.95rem,1.5vw,1.2rem)] leading-snug text-ink-2"
          >
            Wiser sits next to your cursor, sees what you see, and answers out loud in{" "}
            <TextLoop interval={2.2} className="font-semibold text-ink" transition={{ type: "spring", stiffness: 260, damping: 24 }}>
              {["Hindi", "Hinglish", "English"].map((w) => (
                <span key={w}>{w}</span>
              ))}
            </TextLoop>
            . Circle something and say &ldquo;save this&rdquo;, and it keeps it for you.
          </motion.div>

          <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: 0.3 }} className="mt-6 sm:mt-7">
            <HotkeyPad />
          </motion.div>
        </motion.div>

        <motion.div style={reduce ? undefined : { y: cursorsY }} className="absolute inset-0 z-20">
          <RoamingCursors />
        </motion.div>
      </motion.div>
    </section>
  );
}
