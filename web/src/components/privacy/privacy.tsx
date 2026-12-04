"use client";

import { motion } from "motion/react";
import { Check } from "lucide-react";
import { SubText } from "@/components/motion/sub-text";
import { SplitHeading } from "@/components/motion/split-heading";
import { useStageScale } from "@/components/motion/use-stage-scale";
import { cn } from "@/lib/utils";

const SLIPS = [
  { n: 1, title: "You hold the keys.", text: "Wiser captures nothing until you press the hotkey.", stamp: "Only when asked", tilt: -2.2 },
  { n: 2, title: "One screen, once.", text: "Just the screen your cursor is on, once per press. Your other monitors stay out of it.", stamp: "One screen", tilt: 1.6 },
  { n: 3, title: "Gone in two minutes.", text: "The server deletes the screenshot after two minutes. Your history stays on your Mac, never on ours, and you can switch it off. A recording of your voice is kept only for a scrap you save, or if you turn on dictation recordings.", stamp: "Deleted", tilt: 2, },
  { n: 4, title: "Two keys, that's all.", text: "Like any hotkey app, Wiser is told about every key press, but it only reads Control and Option and ignores the rest. It never records which other keys you type.", stamp: "No keylogging", tilt: -1.8 },
];

const spring = { type: "spring", stiffness: 260, damping: 22, mass: 0.9 } as const;

function Tape({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("absolute -top-3 left-1/2 h-6 w-24 -translate-x-1/2 rounded-[3px] bg-buddy/40 [mask-image:linear-gradient(90deg,transparent,black_6%,black_94%,transparent)]", className)}
    />
  );
}

function Stamp({ children, delay }: { children: React.ReactNode; delay: number }) {
  return (
    <motion.span
      initial={{ scale: 2.4, opacity: 0, rotate: -22 }}
      whileInView={{ scale: 1, opacity: 1, rotate: -8 }}
      viewport={{ once: true, margin: "-12% 0px" }}
      transition={{ type: "spring", stiffness: 520, damping: 20, delay }}
      className="absolute bottom-5 right-5 flex items-center gap-1 rounded-lg border-[2.5px] border-buddy px-2.5 py-1 font-display text-[12.5px] font-semibold uppercase tracking-[0.1em] text-buddy"
    >
      <Check className="size-3.5" strokeWidth={3.2} />
      {children}
    </motion.span>
  );
}

export function Privacy() {
  const [stageRef, stageStyle] = useStageScale();
  return (
    <section id="privacy" className="px-3 py-6 sm:px-4">
      <motion.div ref={stageRef} style={stageStyle} className="mx-auto max-w-[1400px] overflow-hidden rounded-[32px] bg-[#eef0f4] px-4 pb-16 pt-14 [background-image:radial-gradient(circle_at_0%_0%,var(--buddy-wash),transparent_55%),radial-gradient(rgba(29,29,31,0.11)_1.2px,transparent_1.6px)] [background-size:auto,22px_22px] sm:rounded-[44px] sm:px-8 sm:pb-24 sm:pt-20">
        <div className="mx-auto mb-14 max-w-2xl text-center">
          <SplitHeading text="Your screen stays yours." className="font-display text-[clamp(2rem,4.6vw,3.8rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-ink" />
          <SubText className="mx-auto mt-4 max-w-md text-balance text-[clamp(0.95rem,1.4vw,1.15rem)] leading-snug text-ink-2">{"Wiser only looks when you ask. Here's exactly what happens, with no fine print."}</SubText>
        </div>

        <div className="mx-auto grid max-w-[1000px] gap-x-8 gap-y-10 sm:grid-cols-2">
          {SLIPS.map((slip, i) => (
            <motion.article
              key={slip.n}
              initial={{ opacity: 0, y: 36, rotate: slip.tilt * 2 }}
              whileInView={{ opacity: 1, y: 0, rotate: slip.tilt }}
              whileHover={{ rotate: 0, y: -6 }}
              viewport={{ once: true, margin: "-10% 0px" }}
              transition={{ ...spring, delay: (i % 2) * 0.12 }}
              className="relative min-h-[15rem] rounded-[22px] bg-white p-7 pb-20 shadow-[0_22px_36px_-18px_rgba(29,29,31,0.35)]"
            >
              <Tape />
              <span className="grid size-8 place-items-center rounded-full bg-buddy-wash font-display text-[15px] font-semibold text-buddy">{slip.n}</span>
              <h3 className="mt-4 font-display text-[1.65rem] font-semibold leading-tight tracking-[-0.02em] text-ink">{slip.title}</h3>
              <p className="mt-2 max-w-[22rem] text-[16px] leading-relaxed text-ink-2">{slip.text}</p>
              <Stamp delay={0.45 + i * 0.1}>{slip.stamp}</Stamp>
            </motion.article>
          ))}

          <motion.article
            initial={{ opacity: 0, y: 36, rotate: 1 }}
            whileInView={{ opacity: 1, y: 0, rotate: -0.8 }}
            whileHover={{ rotate: 0, y: -6 }}
            viewport={{ once: true, margin: "-10% 0px" }}
            transition={spring}
            className="relative rounded-[22px] bg-white p-7 pb-20 shadow-[0_22px_36px_-18px_rgba(29,29,31,0.35)] sm:col-span-2 sm:pb-7 sm:pr-48"
          >
            <Tape className="-rotate-2" />
            <div>
              <h3 className="font-display text-[1.65rem] font-semibold leading-tight tracking-[-0.02em] text-ink">Secrets stay secret.</h3>
              <p className="mt-2 max-w-[40rem] text-[16px] leading-relaxed text-ink-2">
                Password managers are never read. Keys and tokens in the text Wiser reads are masked before it leaves your computer, and the app
                itself carries no API key.
              </p>
            </div>
            <Stamp delay={0.85}>Masked</Stamp>
          </motion.article>

          <motion.article
            initial={{ opacity: 0, y: 36, rotate: -1 }}
            whileInView={{ opacity: 1, y: 0, rotate: 0.8 }}
            whileHover={{ rotate: 0, y: -6 }}
            viewport={{ once: true, margin: "-10% 0px" }}
            transition={spring}
            className="relative rounded-[22px] bg-white p-7 pb-20 shadow-[0_22px_36px_-18px_rgba(29,29,31,0.35)] sm:col-span-2 sm:pb-7 sm:pr-48"
          >
            <Tape className="rotate-2" />
            <div>
              <h3 className="font-display text-[1.65rem] font-semibold leading-tight tracking-[-0.02em] text-ink">Who reads your question.</h3>
              <p className="mt-2 max-w-[40rem] text-[16px] leading-relaxed text-ink-2">
                Your question and the screenshot go to Anthropic&apos;s Claude for the answer, with Google&apos;s Gemini stepping in when Claude
                is busy, and for some drawings and notes. Gemini runs on Google&apos;s free tier, whose terms say what you send may be used to
                improve its products and read by reviewers. If something on your screen is private, don&apos;t ask Wiser about it.
              </p>
            </div>
            <Stamp delay={0.95}>Said plainly</Stamp>
          </motion.article>
        </div>
      </motion.div>
    </section>
  );
}
