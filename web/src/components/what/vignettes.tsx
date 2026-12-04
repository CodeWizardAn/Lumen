"use client";

import { motion } from "motion/react";
import { ArrowUp, Folder, Undo2 } from "lucide-react";
import { Mark, Note } from "@/components/demo/mark";
import { useTicker } from "@/components/what/use-ticker";
import { cn } from "@/lib/utils";

const spring = { type: "spring", stiffness: 260, damping: 26, mass: 0.8 } as const;

export function DictationVignette({ run }: { run: boolean }) {
  const phrase = "can we push the call to four?";
  const cycle = phrase.length + 36;
  const t = useTicker(75, run, 40) % cycle;
  const typed = Math.min(t, phrase.length);
  const held = t < phrase.length + 4;

  return (
    <div className="flex size-full flex-col items-center justify-center gap-5 px-6">
      <div className="w-full max-w-[19rem] rounded-2xl bg-white p-4 shadow-[0_14px_30px_-14px_rgba(29,29,31,0.35)]">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3">Message to Neha</p>
        <p className="min-h-[2.8rem] text-[15px] leading-snug text-ink">
          {phrase.slice(0, typed)}
          <span className={cn("ml-px inline-block h-[1.05em] w-[2px] translate-y-[3px] bg-ink", held ? "" : "animate-pulse")} />
        </p>
      </div>
      <div className="flex items-center gap-3">
        <span
          data-pressed={held}
          className="flex h-11 min-w-[5.6rem] flex-col justify-between rounded-xl border border-hairline bg-white px-2.5 py-1.5 text-ink shadow-[0_4px_0_rgba(29,29,31,0.16)] transition-all duration-75 data-[pressed=true]:translate-y-[3px] data-[pressed=true]:bg-[#fdeceb] data-[pressed=true]:shadow-[0_1px_0_rgba(29,29,31,0.16)]"
        >
          <span className="self-end text-sm leading-none">⌥</span>
          <span className="text-[10px] font-semibold leading-none text-ink-2">right option</span>
        </span>
        <span className="flex h-6 items-center gap-[3px]" aria-hidden="true">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <motion.span
              key={i}
              className="w-[3px] rounded-full bg-[#ff6b6b]"
              animate={{ height: held ? ["20%", "100%", "35%", "80%", "20%"] : "14%" }}
              transition={held ? { duration: 0.7, repeat: Infinity, delay: i * 0.08 } : { duration: 0.2 }}
            />
          ))}
        </span>
      </div>
    </div>
  );
}

/** The silent way to ask: type in the pill, send, and the answer lands under it. */
export function AskVignette({ run }: { run: boolean }) {
  const phrase = "capital of Australia?";
  const cycle = phrase.length + 46;
  const t = useTicker(80, run, 34) % cycle;
  const typed = Math.min(t, phrase.length);
  const ready = typed > 0;
  const sent = t >= phrase.length + 8;

  return (
    <div className="flex size-full flex-col items-center justify-center gap-4 px-6">
      <div className="flex h-[52px] w-full max-w-[19rem] items-center gap-2 rounded-full bg-white py-0 pl-2.5 pr-2 shadow-[inset_0_0_0_1px_rgba(0,0,0,0.07),0_16px_30px_-16px_rgba(17,17,17,0.45)]">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#ecece8] shadow-[inset_0_0_0_1px_rgba(0,0,0,0.25)]">
          <span className="grid size-[19px] place-items-center rounded-full bg-[#17181b]">
            <span className="size-[7px] rotate-12 rounded-[2px] bg-black shadow-[0_0_0_1px_rgba(255,255,255,0.12)]" />
          </span>
        </span>
        <p className="min-w-0 flex-1 truncate pl-1 text-[15px] text-ink">
          {typed === 0 ? <span className="text-ink-3">Ask without speaking</span> : phrase.slice(0, typed)}
          {!sent && <span className="ml-px inline-block h-[1.05em] w-[2px] translate-y-[3px] animate-pulse bg-[#e5352b]" />}
        </p>
        <span className={cn("grid size-9 shrink-0 place-items-center rounded-full transition-[background-color,color,scale] duration-300", ready ? "bg-[#0a0a0a] text-white" : "bg-[#ececee] text-[#a1a1aa]", sent && "scale-90")}>
          <ArrowUp className="size-[18px]" strokeWidth={2.3} />
        </span>
      </div>
      <motion.div
        initial={false}
        animate={sent ? { opacity: 1, y: 0, filter: "blur(0px)", scale: 1 } : { opacity: 0, y: -10, filter: "blur(5px)", scale: 0.96 }}
        transition={spring}
        className="w-full max-w-[19rem] rounded-2xl bg-white px-4 py-3 shadow-[0_14px_30px_-14px_rgba(29,29,31,0.35)]"
      >
        <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3">Answer</p>
        <p className="mt-1 text-[17px] font-semibold leading-snug tracking-[-0.015em] text-ink">Canberra</p>
      </motion.div>
    </div>
  );
}

export function MarksVignette({ run }: { run: boolean }) {
  const t = useTicker(1400, run, 2) % 6;
  const on = t >= 1 && t <= 4;

  return (
    <div className="flex size-full items-center justify-center">
      <div className="relative w-[17rem] rounded-2xl bg-[#fbfaf5] px-6 pb-12 pt-7 shadow-[0_14px_30px_-14px_rgba(29,29,31,0.35)] [background-image:repeating-linear-gradient(transparent_0,transparent_29px,rgba(91,124,240,0.14)_29px,rgba(91,124,240,0.14)_30px)]">
        <p className="text-[11px] font-semibold tracking-[0.1em] text-black/35">QUESTION 7</p>
        <p className="mt-3 text-[26px] leading-[1.2] text-ink">
          2 + 3 × 4{" "}
          <Mark kind="circle" on={on} delay={0.1}>
            = 20
          </Mark>
        </p>
        <Note on={on} delay={0.8} className="bottom-3 right-4 text-[28px] text-ink">
          × comes first → 14
        </Note>
      </div>
    </div>
  );
}

const FILES = [
  { name: "IMG_2041.png", col: 0, row: 0, from: [6, 14] },
  { name: "invoice.pdf", col: 1, row: 0, from: [56, 8] },
  { name: "notes.txt", col: 2, row: 0, from: [30, 42] },
  { name: "shot.png", col: 0, row: 1, from: [68, 34] },
  { name: "tax.pdf", col: 1, row: 1, from: [10, 58] },
  { name: "resume.docx", col: 2, row: 1, from: [54, 58] },
];
const FOLDERS = ["Images", "PDFs", "Docs"];

export function TidyVignette({ run }: { run: boolean }) {
  const t = useTicker(650, run, 8) % 14;
  const sorted = t >= 6 && t <= 11;
  const planning = t >= 3 && t < 6;

  return (
    <div className="relative size-full">
      {FOLDERS.map((name, i) => (
        <motion.div
          key={name}
          initial={false}
          animate={{ opacity: sorted ? 1 : 0, y: sorted ? 0 : 8 }}
          transition={{ duration: 0.3 }}
          className="absolute top-[10%] flex items-center gap-1.5 text-[11px] font-semibold text-ink-2"
          style={{ left: `${6 + i * 32}%` }}
        >
          <Folder className="size-3.5" strokeWidth={2.2} />
          {name}
        </motion.div>
      ))}

      {FILES.map((f) => (
        <motion.span
          key={f.name}
          initial={false}
          animate={{ left: `${sorted ? 6 + f.col * 32 : f.from[0]}%`, top: `${sorted ? 30 + f.row * 24 : f.from[1]}%`, rotate: sorted ? 0 : (f.from[0] % 7) - 3 }}
          transition={{ ...spring, delay: sorted ? (f.col + f.row) * 0.05 : 0 }}
          className="absolute rounded-lg bg-white px-2.5 py-1.5 text-[11px] font-medium text-ink shadow-[0_6px_14px_-8px_rgba(29,29,31,0.4)]"
        >
          {f.name}
        </motion.span>
      ))}

      <motion.div
        initial={false}
        animate={{ opacity: planning ? 1 : 0, y: planning ? 0 : 10, scale: planning ? 1 : 0.95 }}
        transition={spring}
        className="absolute inset-x-6 bottom-4 flex items-center justify-between rounded-2xl bg-[rgba(28,28,32,0.96)] py-2 pl-4 pr-2 text-white shadow-[0_16px_30px_-12px_rgba(10,10,20,0.6)]"
      >
        <span className="text-[12.5px] font-medium">Tidy 6 files into 3 folders?</span>
        <span className={cn("rounded-full px-3.5 py-1 text-[12px] font-semibold transition-colors", t === 5 ? "bg-[#30d158] text-black" : "bg-[#007aff]")}>Tidy</span>
      </motion.div>

      <motion.div
        initial={false}
        animate={{ opacity: sorted && t >= 9 ? 1 : 0, y: sorted && t >= 9 ? 0 : 10 }}
        transition={spring}
        className="absolute bottom-4 right-6 flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-[12px] font-semibold text-ink shadow-[0_8px_18px_-8px_rgba(29,29,31,0.45)]"
      >
        <Undo2 className="size-3.5" strokeWidth={2.4} />
        Undo
      </motion.div>
    </div>
  );
}

const FLOW = [
  { label: "Input", x: 6, color: "#7fb5f0", step: 1 },
  { label: "Guess", x: 90, color: "#c28be8", step: 1 },
  { label: "Compare", x: 174, color: "#ffc83d", step: 2 },
  { label: "Loss", x: 258, color: "#ff8a7a", step: 3 },
];
const CAPTIONS = ["Data goes in, and the network makes a guess.", "The guess is checked against the right answer.", "How far off it was becomes the loss.", "The loss nudges the weights, and round it goes."];
const BOX = { y: 36, w: 66, h: 34 };

function boxPath(x: number) {
  const { y, w, h } = BOX;
  const r = 9;
  return `M${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h - r}Q${x + w} ${y + h} ${x + w - r} ${y + h}H${x + r}Q${x} ${y + h} ${x} ${y + h - r}V${y + r}Q${x} ${y} ${x + r} ${y}Z`;
}

/** A line that draws itself in, the way Wiser's diagrams build on screen. */
function Stroke({ d, shown, color, delay = 0 }: { d: string; shown: boolean; color: string; delay?: number }) {
  return (
    <motion.path
      d={d}
      fill="none"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      initial={false}
      animate={{ pathLength: shown ? 1 : 0, opacity: shown ? 1 : 0 }}
      transition={shown ? { pathLength: { duration: 0.55, delay, ease: "easeInOut" }, opacity: { duration: 0.1, delay } } : { duration: 0.2 }}
    />
  );
}

function Fade({ shown, delay = 0, children }: { shown: boolean; delay?: number; children: React.ReactNode }) {
  return (
    <motion.g initial={false} animate={{ opacity: shown ? 1 : 0 }} transition={{ duration: 0.3, delay: shown ? delay : 0 }}>
      {children}
    </motion.g>
  );
}

export function PicturesVignette({ run }: { run: boolean }) {
  const t = useTicker(1700, run, 6) % 8;
  const step = Math.min(t, 4);
  const cy = BOX.y + BOX.h / 2;

  return (
    <div className="flex size-full items-center justify-center px-4">
      <div className="w-full max-w-[27rem] rounded-[22px] bg-[rgba(28,28,32,0.96)] p-4 pb-3 text-white shadow-[0_20px_36px_-14px_rgba(10,10,20,0.6)]">
        <div className="mb-1 flex items-center justify-between">
          <p className="text-[12px] font-semibold text-white/80">How a network learns</p>
          <span className="flex gap-1">
            {[1, 2, 3, 4].map((n) => (
              <span key={n} className={cn("h-1.5 w-4 rounded-full transition-colors duration-300", n <= step ? "bg-white/85" : "bg-white/15")} />
            ))}
          </span>
        </div>

        <svg viewBox="0 0 330 140" className="w-full">
          {FLOW.map((node, i) => {
            const shown = step >= node.step;
            const delay = i === 1 ? 0.45 : 0;
            return (
              <g key={node.label}>
                <Stroke d={boxPath(node.x)} shown={shown} color={node.color} delay={delay} />
                <Fade shown={shown} delay={delay + 0.35}>
                  <text x={node.x + BOX.w / 2} y={cy + 4} textAnchor="middle" fontSize="11.5" fontWeight="600" fill="white">
                    {node.label}
                  </text>
                </Fade>
                {i > 0 && (
                  <>
                    <Stroke d={`M${FLOW[i - 1].x + BOX.w + 2} ${cy}H${node.x - 3}`} shown={shown} color="rgba(255,255,255,0.55)" delay={delay + 0.2} />
                    <Fade shown={shown} delay={delay + 0.4}>
                      <path d={`M${node.x - 8} ${cy - 4}L${node.x - 3} ${cy}L${node.x - 8} ${cy + 4}`} fill="none" stroke="rgba(255,255,255,0.55)" strokeWidth={2} strokeLinecap="round" />
                    </Fade>
                  </>
                )}
              </g>
            );
          })}

          <Fade shown={step >= 2} delay={0.5}>
            <text x={207} y={14} textAnchor="middle" fontSize="9.5" fill="rgba(255,255,255,0.55)">
              right answer
            </text>
            <path d="M207 19V32M203.5 27.5L207 32L210.5 27.5" fill="none" stroke="rgba(255,255,255,0.4)" strokeWidth={1.6} strokeLinecap="round" />
          </Fade>

          <Stroke d={`M291 ${BOX.y + BOX.h + 2}C291 124 123 124 123 ${BOX.y + BOX.h + 3}`} shown={step >= 4} color="#6fe3b4" />
          <Fade shown={step >= 4} delay={0.5}>
            <path d={`M118.5 ${BOX.y + BOX.h + 9.5}L123 ${BOX.y + BOX.h + 3}L127.5 ${BOX.y + BOX.h + 9.5}`} fill="none" stroke="#6fe3b4" strokeWidth={2} strokeLinecap="round" />
            <text x={207} y={134} textAnchor="middle" fontSize="10" fontWeight="600" fill="#6fe3b4">
              adjust the weights
            </text>
          </Fade>
        </svg>

        <div className="mt-1 flex h-7 items-center gap-2 border-t border-white/10 pt-2">
          <span className="grid size-5 shrink-0 place-items-center rounded-full bg-white/12 text-[10px] font-semibold">{step || "·"}</span>
          <motion.p key={step} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="truncate text-[12px] text-white/75">
            {step === 0 ? "Drawing…" : CAPTIONS[step - 1]}
          </motion.p>
        </div>
      </div>
    </div>
  );
}
