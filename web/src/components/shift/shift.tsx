"use client";

import { motion, useInView, useReducedMotion } from "motion/react";
import { Paperclip } from "lucide-react";
import { useRef } from "react";
import { Mark } from "@/components/demo/mark";
import { SubText } from "@/components/motion/sub-text";
import { SplitHeading } from "@/components/motion/split-heading";
import { cn } from "@/lib/utils";

const spring = { type: "spring", stiffness: 200, damping: 26 } as const;

function CommandLine() {
  return (
    <div className="size-full rounded-2xl bg-[#111] p-4 font-mono text-[12px] leading-relaxed text-[#9be89b] shadow-[0_14px_30px_-14px_rgba(29,29,31,0.5)]">
      <p>C:\&gt; run analysis.exe</p>
      <p>Bad command or file name</p>
      <p>
        C:\&gt; <span className="inline-block h-[1em] w-[0.55em] translate-y-[2px] animate-pulse bg-[#9be89b]" />
      </p>
    </div>
  );
}

function ChatBox() {
  return (
    <div className="flex size-full flex-col gap-2.5 rounded-2xl bg-white p-4 shadow-[0_14px_30px_-14px_rgba(29,29,31,0.35)]">
      <div className="flex flex-col items-end gap-1 self-end">
        <span className="flex items-center gap-1 rounded-lg bg-black/5 px-2 py-1 text-[10.5px] text-ink-2">
          <Paperclip className="size-3" strokeWidth={2.4} />
          screenshot.png
        </span>
        <p className="rounded-2xl rounded-br-md bg-[#e9eefd] px-3 py-1.5 text-[11.5px] text-ink">Can you explain this?</p>
      </div>
      <div className="flex flex-col gap-1.5" aria-hidden="true">
        {[100, 92, 97, 64].map((w, i) => (
          <span key={i} className="h-1.5 rounded-full bg-black/10" style={{ width: `${w}%` }} />
        ))}
      </div>
    </div>
  );
}

function YourScreen({ on }: { on: boolean }) {
  return (
    <div className="relative size-full rounded-2xl bg-[#fbfaf5] p-4 shadow-[0_14px_30px_-14px_rgba(29,29,31,0.35)]">
      <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-black/35">Lecture 4 · Backprop</p>
      <p className="mt-2 text-[13px] leading-snug text-ink">
        Weights are updated by the{" "}
        <Mark kind="underline" on={on} delay={0.3}>
          gradient
        </Mark>{" "}
        of the loss.
      </p>
      <motion.div
        initial={false}
        animate={{ opacity: on ? 1 : 0, y: on ? 0 : 10 }}
        transition={{ ...spring, delay: on ? 0.9 : 0 }}
        className="absolute bottom-3 right-3 flex items-center gap-1 rounded-xl bg-[rgba(28,28,32,0.96)] px-2 py-2 text-[9px] font-semibold text-white shadow-[0_12px_24px_-10px_rgba(10,10,20,0.6)]"
      >
        <span className="rounded border border-[#7fb5f0] px-1">Guess</span>
        <span className="text-white/50">→</span>
        <span className="rounded border border-[#ff8a7a] px-1">Loss</span>
        <span className="text-[#6fe3b4]">↺</span>
      </motion.div>
      <motion.div
        initial={false}
        animate={{ opacity: on ? 1 : 0 }}
        transition={{ duration: 0.3, delay: on ? 0.5 : 0 }}
        className="absolute bottom-3 left-3 flex items-center gap-1.5 rounded-full bg-buddy px-2.5 py-1 text-[10px] font-semibold text-white"
      >
        <span className="flex h-2.5 items-center gap-[2px]" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <motion.span
              key={i}
              className="w-[2px] rounded-full bg-white"
              animate={on ? { height: ["30%", "100%", "30%"] } : { height: "30%" }}
              transition={on ? { duration: 0.7, repeat: Infinity, delay: i * 0.12 } : { duration: 0.2 }}
            />
          ))}
        </span>
        Speaking
      </motion.div>
    </div>
  );
}

interface Era {
  when: string;
  name: string;
  text: string;
  Scene: (props: { on: boolean }) => React.ReactNode;
}

const ERAS: Era[] = [
  { when: "1981", name: "The command line", text: "You learned the computer's language, one command at a time.", Scene: CommandLine },
  { when: "Today", name: "The chat box", text: "You leave your work, paste a screenshot, explain it in text and read an essay.", Scene: ChatBox },
  { when: "Wiser", name: "Your screen", text: "It comes to your work: it talks, points at the spot, draws how it works and does the task.", Scene: YourScreen },
];

export function Shift() {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, margin: "-20% 0px" });
  const reduce = useReducedMotion();

  return (
    <section id="why" className="px-4 py-24 sm:px-6 sm:py-32">
      <div className="mx-auto max-w-[1100px]">
        <div className="mx-auto mb-12 max-w-3xl text-center">
          <SplitHeading text="The chat box is the command line of AI." className="font-display text-[clamp(2rem,4.6vw,3.8rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-ink" />
          <SubText className="mx-auto mt-4 max-w-lg text-balance text-[clamp(0.95rem,1.4vw,1.15rem)] leading-snug text-ink-2">
            {"In 1981 you typed commands. Today you type prompts. Wiser skips the box and works where you already are."}
          </SubText>
        </div>

        <div ref={ref} className="grid gap-5 lg:grid-cols-3">
          {ERAS.map((era, i) => {
            const isWiser = i === ERAS.length - 1;
            return (
              <motion.article
                key={era.name}
                initial={reduce ? false : { opacity: 0, y: 28 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-10% 0px" }}
                transition={{ ...spring, delay: i * 0.15 }}
                className={cn(
                  "flex flex-col overflow-hidden rounded-[28px] border bg-white shadow-[0_24px_50px_-26px_rgba(29,29,31,0.4)]",
                  isWiser ? "border-buddy/50 ring-4 ring-buddy/15" : "border-white/80"
                )}
              >
                <div aria-hidden="true" className={cn("h-48 p-5", isWiser ? "bg-buddy-wash" : "bg-[#f1f2f5]")}>
                  <era.Scene on={inView || !!reduce} />
                </div>
                <div className="p-6">
                  <p className={cn("text-[12px] font-semibold uppercase tracking-[0.1em]", isWiser ? "text-buddy" : "text-ink-3")}>{era.when}</p>
                  <h3 className="mt-1 font-display text-[1.45rem] font-semibold leading-tight tracking-[-0.02em] text-ink">{era.name}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-ink-2">{era.text}</p>
                </div>
              </motion.article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
