"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Sparkles } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";

interface Script {
  ask: string;
  reply: string;
}

interface CursorConfig {
  name: string;
  color: string;
  delay: number;
  side: "left" | "right";
  wideOnly?: boolean;
  spots: [number, number][];
  scripts: Script[];
}

const CURSORS: CursorConfig[] = [
  {
    name: "Aarav",
    color: "var(--buddy)",
    delay: 1800,
    side: "right",
    spots: [[4, 80], [7, 87], [5, 74], [8, 84]],
    scripts: [
      { ask: "hey wiser... help me with homework", reply: "Solved. Step 1 is circled on your sheet." },
      { ask: "ye error kya hai?", reply: "Missing import, line 42. Fixed it." },
    ],
  },
  {
    name: "Meera",
    color: "#5b7cf0",
    delay: 5200,
    side: "right",
    wideOnly: true,
    spots: [[26, 86], [29, 78], [27, 90], [31, 83]],
    scripts: [
      { ask: "reply formal mein likh do", reply: "Typed at your cursor. Polite, 3 lines." },
      { ask: "summarise this PDF", reply: "12 pages in 4 bullets. Done." },
    ],
  },
  {
    name: "Kabir",
    color: "#e8587e",
    delay: 8600,
    side: "right",
    wideOnly: true,
    spots: [[49, 84], [52, 91], [50, 76], [53, 86]],
    scripts: [
      { ask: "Downloads tidy kar do", reply: "212 files sorted. Undo anytime." },
      { ask: "explain this chart", reply: "Sales up 18%. Here's why." },
    ],
  },
  {
    name: "Zoya",
    color: "#2fa27c",
    delay: 3600,
    side: "left",
    spots: [[93, 80], [90, 90], [94, 86], [91, 73]],
    scripts: [
      { ask: "is question ka hint do", reply: "Try factoring first. No spoilers." },
      { ask: "where do I click?", reply: "That blue button. I drew an arrow." },
    ],
  },
];

function Cursor({ config, still }: { config: CursorConfig; still: boolean }) {
  const first = config.scripts[0];
  const [pos, setPos] = useState(config.spots[0]);
  const [ask, setAsk] = useState(still ? first.ask : "");
  const [typing, setTyping] = useState(false);
  const [reply, setReply] = useState<string | null>(still ? first.reply : null);

  useEffect(() => {
    if (still) return;
    let dead = false;
    const timers: number[] = [];
    const sleep = (ms: number) => new Promise<void>((resolve) => timers.push(window.setTimeout(resolve, ms)));

    (async () => {
      await sleep(config.delay);
      for (let i = 0; !dead; i++) {
        setPos(config.spots[i % config.spots.length]);
        await sleep(2600);
        const script = config.scripts[i % config.scripts.length];
        setTyping(true);
        for (let c = 1; c <= script.ask.length; c++) {
          setAsk(script.ask.slice(0, c));
          await sleep(34 + Math.random() * 34);
        }
        setTyping(false);
        await sleep(650);
        setReply(script.reply);
        await sleep(3800);
        setReply(null);
        await sleep(450);
        setAsk("");
        await sleep(900);
      }
    })();

    return () => {
      dead = true;
      timers.forEach(window.clearTimeout);
    };
  }, [config, still]);

  const flip = config.side === "left";

  return (
    <motion.div
      className="absolute"
      initial={false}
      animate={{ left: `${pos[0]}%`, top: `${pos[1]}%` }}
      transition={{ type: "spring", stiffness: 38, damping: 15, mass: 1.1 }}
    >
      <div className="relative">
        <svg viewBox="0 0 20 22" className="size-6 -rotate-12 drop-shadow-[0_2px_3px_rgba(29,29,31,0.35)]">
          <path d="M2 1.5 18 10.2l-7.2 1.9L7.6 20 2 1.5Z" style={{ fill: config.color, paintOrder: "stroke" }} stroke="white" strokeWidth="2.6" strokeLinejoin="round" />
        </svg>
        <span className="absolute left-5 top-5 rounded-full px-2.5 py-0.5 text-xs font-semibold text-white shadow-md" style={{ background: config.color }}>
          {config.name}
        </span>

        <div className={cn("absolute bottom-full mb-1.5 flex w-max max-w-[11.5rem] flex-col gap-1.5 sm:max-w-[14rem]", flip ? "right-0 items-end" : "left-0 items-start")}>
          <AnimatePresence>
            {ask && (
              <motion.p
                key="ask"
                initial={{ opacity: 0, scale: 0.85, y: 6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={{ type: "spring", stiffness: 420, damping: 28 }}
                className={cn("rounded-2xl px-3 py-1.5 text-[13px] font-medium leading-snug text-white shadow-lg sm:text-sm", flip ? "rounded-br-sm" : "rounded-bl-sm")}
                style={{ background: config.color, transformOrigin: flip ? "bottom right" : "bottom left" }}
              >
                {ask}
                {typing && <span className="ml-0.5 inline-block h-[1em] w-[2px] translate-y-[2px] animate-pulse bg-white" />}
              </motion.p>
            )}
            {reply && (
              <motion.p
                key="reply"
                initial={{ opacity: 0, scale: 0.8, y: 8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={{ type: "spring", stiffness: 380, damping: 24 }}
                className="flex items-start gap-1.5 rounded-2xl bg-white py-1.5 pl-1.5 pr-3 text-[12.5px] font-medium leading-snug text-ink shadow-lg sm:text-[13.5px]"
                style={{ transformOrigin: flip ? "top right" : "top left" }}
              >
                <span className="mt-px grid size-5 shrink-0 place-items-center rounded-full bg-ink text-white">
                  <Sparkles className="size-3" strokeWidth={2.4} />
                </span>
                {reply}
              </motion.p>
            )}
          </AnimatePresence>
        </div>
      </div>
    </motion.div>
  );
}

const WIDE = "(min-width: 1280px)";
const subscribeWide = (cb: () => void) => {
  const mq = window.matchMedia(WIDE);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};

export function RoamingCursors() {
  const reduce = useReducedMotion();
  const wide = useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE).matches, () => false);
  const visible = CURSORS.filter((c) => wide || !c.wideOnly);
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
      {visible.map((config, i) => (
        <Cursor key={config.name} config={config} still={!!reduce && i % 2 === 0} />
      ))}
    </div>
  );
}
