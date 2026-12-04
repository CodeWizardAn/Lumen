"use client";

import confetti from "canvas-confetti";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Image from "next/image";
import { useRef } from "react";
import { useBuddy } from "@/components/buddy-provider";
import { BUDDIES, type Buddy, type BuddyId } from "@/lib/buddies";
import { SubText } from "@/components/motion/sub-text";
import { SplitHeading } from "@/components/motion/split-heading";
import { useStageScale } from "@/components/motion/use-stage-scale";
import { playGotIt } from "@/lib/key-sound";

const SPOTS: Record<BuddyId, { x: number; y: number; rot: number }> = {
  cat: { x: 6, y: 10, rot: -6 },
  bunny: { x: 37, y: 4, rot: 5 },
  panda: { x: 68, y: 12, rot: -4 },
  pig: { x: 16, y: 54, rot: 4 },
  capybara: { x: 52, y: 54, rot: -7 },
};

const spring = { type: "spring", stiffness: 320, damping: 24, mass: 0.8 } as const;

function Sticker({
  buddy,
  selected,
  boardRef,
  onPick,
}: {
  buddy: Buddy;
  selected: boolean;
  boardRef: React.RefObject<HTMLDivElement | null>;
  onPick: (buddy: Buddy, el: HTMLElement) => void;
}) {
  const spot = SPOTS[buddy.id];
  const ref = useRef<HTMLButtonElement>(null);
  const start = useRef({ x: 0, y: 0 });

  return (
    <motion.button
      ref={ref}
      type="button"
      aria-pressed={selected}
      aria-label={`Pick ${buddy.name}. ${buddy.line}`}
      drag
      dragConstraints={boardRef}
      dragElastic={0.12}
      dragMomentum={false}
      whileHover={{ scale: 1.1, rotate: 0 }}
      whileDrag={{ scale: 1.18, rotate: 0, zIndex: 40, cursor: "grabbing" }}
      whileTap={{ scale: 1.04 }}
      onTapStart={(_, info) => (start.current = info.point)}
      onTap={(_, info) => {
        const moved = Math.hypot(info.point.x - start.current.x, info.point.y - start.current.y);
        if (moved < 6 && ref.current) onPick(buddy, ref.current);
      }}
      onKeyDown={(e) => {
        if ((e.key === "Enter" || e.key === " ") && ref.current) {
          e.preventDefault();
          onPick(buddy, ref.current);
        }
      }}
      initial={{ rotate: spot.rot }}
      animate={{ rotate: selected ? 0 : spot.rot, scale: selected ? 1.08 : 1 }}
      transition={spring}
      className="absolute w-[clamp(5.2rem,15vw,9.5rem)] cursor-grab touch-none select-none rounded-3xl outline-offset-4"
      style={{ left: `${spot.x}%`, top: `${spot.y}%`, zIndex: selected ? 20 : 1 }}
    >
      <motion.span
        animate={{ y: [0, -7, 0] }}
        transition={{ duration: 3.2 + (spot.x % 5) * 0.35, repeat: Infinity, ease: "easeInOut", delay: (spot.y % 7) * 0.2 }}
        className="block"
      >
        <Image src={buddy.sticker} alt="" width={300} height={300} draggable={false} className="pointer-events-none size-full object-contain drop-shadow-[0_8px_10px_rgba(29,29,31,0.28)]" />
      </motion.span>
      <AnimatePresence>
        {selected && (
          <motion.span
            initial={{ scale: 2.4, opacity: 0, rotate: -30 }}
            animate={{ scale: 1, opacity: 1, rotate: -10 }}
            exit={{ opacity: 0, scale: 0.8 }}
            transition={{ type: "spring", stiffness: 500, damping: 22 }}
            className="absolute -bottom-1 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md border-2 px-2 py-0.5 font-display text-[11px] font-semibold uppercase tracking-[0.12em] sm:text-xs"
            style={{ borderColor: buddy.color, color: buddy.color, background: "rgba(255,255,255,0.88)" }}
          >
            Yours
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}

export function Buddies() {
  const { buddy, select } = useBuddy();
  const reduce = useReducedMotion();
  const boardRef = useRef<HTMLDivElement>(null);
  const [stageRef, stageStyle] = useStageScale();

  const pick = (picked: Buddy, el: HTMLElement) => {
    if (picked.id === buddy.id) return;
    select(picked.id);
    playGotIt();
    if (reduce) return;
    const r = el.getBoundingClientRect();
    confetti({
      particleCount: 26,
      spread: 62,
      startVelocity: 22,
      scalar: 0.8,
      ticks: 120,
      colors: [picked.color, "#ffffff", "#ffc83d"],
      origin: { x: (r.left + r.width / 2) / window.innerWidth, y: (r.top + r.height / 2) / window.innerHeight },
    });
  };

  return (
    <section id="buddies" className="px-3 py-6 sm:px-4">
      <motion.div ref={stageRef} style={stageStyle} className="mx-auto max-w-[1400px] overflow-hidden rounded-[32px] bg-buddy-wash px-4 pb-14 pt-14 transition-colors duration-500 [background-image:radial-gradient(rgba(29,29,31,0.12)_1.2px,transparent_1.6px)] [background-size:22px_22px] animate-dots sm:rounded-[44px] sm:px-8 sm:pb-20 sm:pt-20">
        <div className="mx-auto mb-12 max-w-2xl text-center">
          <SplitHeading text="Pick your buddy." className="font-display text-[clamp(2rem,4.6vw,3.8rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-ink" />
          <SubText className="mx-auto mt-4 max-w-md text-balance text-[clamp(0.95rem,1.4vw,1.15rem)] leading-snug text-ink-2">Five stickers, five personalities. Drag them around, tap the one you like, and the whole page takes its color.</SubText>
        </div>

        <div className="mx-auto grid max-w-[1100px] items-center gap-6 md:grid-cols-[1.45fr_1fr] md:gap-8">
          <div ref={boardRef} className="relative aspect-[4/3] w-full overflow-hidden rounded-[28px] bg-white/70 shadow-[0_30px_60px_-30px_rgba(29,29,31,0.4)] ring-1 ring-white sm:aspect-[16/11]">
            <span aria-hidden="true" className="absolute left-4 top-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-3">Sticker sheet</span>
            {BUDDIES.map((b) => (
              <Sticker key={b.id} buddy={b} selected={b.id === buddy.id} boardRef={boardRef} onPick={pick} />
            ))}
          </div>

          <div className="flex flex-col items-center gap-5 text-center" aria-live="polite">
            <div className="relative">
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.div
                  key={buddy.id}
                  initial={{ scale: 0.4, rotate: -16, opacity: 0 }}
                  animate={{ scale: 1, rotate: 0, opacity: 1 }}
                  exit={{ scale: 0.5, rotate: 14, opacity: 0 }}
                  transition={{ type: "spring", stiffness: 260, damping: 16 }}
                >
                  <Image src={buddy.sticker} alt={buddy.name} width={400} height={400} className="size-[clamp(9rem,22vw,13rem)] object-contain drop-shadow-[0_16px_18px_rgba(29,29,31,0.3)]" />
                </motion.div>
              </AnimatePresence>
            </div>

            <div className="flex flex-col items-center gap-3">
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={buddy.id}
                  initial={{ y: 12, opacity: 0, rotate: -3 }}
                  animate={{ y: 0, opacity: 1, rotate: -2 }}
                  exit={{ y: -8, opacity: 0 }}
                  transition={{ type: "spring", stiffness: 380, damping: 26 }}
                  className="rounded-2xl bg-buddy px-6 py-2 font-display text-[2rem] font-semibold leading-tight text-white shadow-[0_10px_18px_-8px_rgba(29,29,31,0.4)]"
                >
                  {buddy.name}
                </motion.span>
              </AnimatePresence>
              <p className="max-w-[17rem] text-balance text-[17px] leading-snug text-ink">{buddy.line}</p>
              <p className="text-sm text-ink-2">You pick yours the first time you open Wiser.</p>
            </div>
          </div>
        </div>
      </motion.div>
    </section>
  );
}
