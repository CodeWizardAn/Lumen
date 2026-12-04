"use client";

import { motion } from "motion/react";
import { Check, Copy, Sparkles } from "lucide-react";
import { useState } from "react";

export type CardData =
  | { kind: "steps"; title: string; steps: string[] }
  | { kind: "diff"; title: string; removed: string; added: string; note: string }
  | { kind: "draft"; title: string; text: string };

const RIM = "conic-gradient(from 0deg, #ff6b6b, #c28be8, #5b7cf0, #7fb5f0, #5ec8a0, #ff6b6b)";

export function AnswerCard({ data, onInsert, inserted }: { data: CardData; onInsert: () => void; inserted: boolean }) {
  const [copied, setCopied] = useState(false);

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.9, y: 14 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.94, y: 8 }}
      transition={{ type: "spring", stiffness: 300, damping: 30, mass: 0.8 }}
      className="relative w-full overflow-hidden rounded-[26px] p-[1.5px] shadow-[0_30px_60px_-20px_rgba(10,10,20,0.6)]"
    >
      <motion.span
        aria-hidden="true"
        initial={{ rotate: 0, opacity: 1 }}
        animate={{ rotate: 360, opacity: 0.55 }}
        transition={{ rotate: { duration: 1.6, ease: "easeOut" }, opacity: { duration: 1.6 } }}
        className="absolute left-1/2 top-1/2 size-[220%] -translate-x-1/2 -translate-y-1/2"
        style={{ background: RIM }}
      />
      <div className="relative rounded-[24.5px] bg-[rgba(28,28,32,0.96)] p-4 text-white backdrop-blur-xl">
        <div className="mb-3 flex items-center gap-2">
          <span className="grid size-6 place-items-center rounded-full bg-white/12">
            <Sparkles className="size-3.5" strokeWidth={2.4} />
          </span>
          <span className="text-[13px] font-semibold tracking-[-0.01em]">{data.title}</span>
          <span className="ml-auto text-[11px] text-white/40">Wiser</span>
        </div>

        {data.kind === "steps" && (
          <ol className="flex flex-col gap-2.5">
            {data.steps.map((step, i) => {
              const last = i === data.steps.length - 1;
              return (
                <motion.li
                  key={step}
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.25 + i * 0.22 }}
                  className="flex items-start gap-2.5 text-[14.5px] leading-snug"
                >
                  <span className={`mt-px grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold ${last ? "bg-[#30d158] text-black" : "bg-white/14"}`}>
                    {last ? <Check className="size-3" strokeWidth={3} /> : i + 1}
                  </span>
                  <span className={last ? "font-semibold text-[#7dffa0]" : "text-white/85"}>{step}</span>
                </motion.li>
              );
            })}
          </ol>
        )}

        {data.kind === "diff" && (
          <div className="flex flex-col gap-2">
            <div className="overflow-x-auto rounded-xl bg-black/35 py-2 font-mono text-[12.5px] leading-6">
              <p className="whitespace-pre bg-[#ff5f57]/16 px-3 text-[#ff9a94]">− {data.removed}</p>
              <p className="whitespace-pre bg-[#30d158]/16 px-3 text-[#8dffa9]">+ {data.added}</p>
            </div>
            <p className="text-[13px] leading-snug text-white/60">{data.note}</p>
          </div>
        )}

        {data.kind === "draft" && (
          <div className="flex flex-col gap-3">
            <p className="whitespace-pre-line rounded-xl bg-white/8 p-3 text-[14px] leading-snug text-white/90">{data.text}</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onInsert}
                className="rounded-full bg-[#007aff] px-4 py-1.5 text-[13px] font-semibold text-white transition-transform active:scale-95"
              >
                {inserted ? "Typed in" : "Insert"}
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(data.text);
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1400);
                  } catch {}
                }}
                className="flex items-center gap-1.5 rounded-full bg-white/12 px-4 py-1.5 text-[13px] font-semibold transition-transform active:scale-95"
              >
                {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          </div>
        )}
      </div>
    </motion.div>
  );
}
