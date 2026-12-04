"use client";

import { AnimatePresence, motion } from "motion/react";
import { Mic, Volume2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AnswerStack } from "@/components/answers/answers";
import { AnswerCard } from "@/components/demo/answer-card";
import { EMAIL_DRAFT, SCENARIOS } from "@/components/demo/scenarios";
import { playKey, playListen } from "@/lib/key-sound";
import { SubText } from "@/components/motion/sub-text";
import { GlowEffect } from "@/components/ui/glow-effect";
import { SplitHeading } from "@/components/motion/split-heading";
import { useStageScale } from "@/components/motion/use-stage-scale";
import { cn } from "@/lib/utils";

type Phase = "idle" | "listening" | "thinking" | "answered";

const CANVAS = { w: 800, h: 500 };
const spring = { type: "spring", stiffness: 380, damping: 32, mass: 0.7 } as const;

function Bars() {
  return (
    <span className="flex h-5 items-center gap-[3px]" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => (
        <motion.span
          key={i}
          className="w-[3px] rounded-full bg-white"
          animate={{ height: ["25%", "100%", "40%", "85%", "25%"] }}
          transition={{ duration: 0.8, repeat: Infinity, delay: i * 0.1, ease: "easeInOut" }}
        />
      ))}
    </span>
  );
}

export function Demo() {
  const [index, setIndex] = useState(0);
  const [phase, setPhaseState] = useState<Phase>("idle");
  const [heard, setHeard] = useState("");
  const [tooShort, setTooShort] = useState(false);
  const [inserted, setInserted] = useState(false);
  const [scale, setScale] = useState(0);

  const [stageRef, stageStyle] = useStageScale();
  const scenario = SCENARIOS[index];
  const phaseRef = useRef<Phase>("idle");
  const indexRef = useRef(0);
  const startedAt = useRef(0);
  const timers = useRef<number[]>([]);
  const canvasRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const windowRef = useRef<HTMLDivElement>(null);
  const [stackHeight, setStackHeight] = useState(540);
  const inView = useRef(false);

  const setPhase = useCallback((p: Phase) => {
    phaseRef.current = p;
    setPhaseState(p);
  }, []);

  const clearTimers = useCallback(() => {
    timers.current.forEach(window.clearTimeout);
    timers.current = [];
  }, []);

  const reset = useCallback(() => {
    clearTimers();
    setPhase("idle");
    setHeard("");
    setTooShort(false);
    setInserted(false);
  }, [clearTimers, setPhase]);

  const begin = useCallback(() => {
    if (phaseRef.current === "listening" || phaseRef.current === "thinking") return;
    clearTimers();
    setInserted(false);
    setTooShort(false);
    setHeard("");
    setPhase("listening");
    startedAt.current = performance.now();
    playKey("down");
    playListen();
    const ask = SCENARIOS[indexRef.current].ask;
    for (let c = 1; c <= ask.length; c++) {
      timers.current.push(window.setTimeout(() => setHeard(ask.slice(0, c)), 350 + c * 55));
    }
  }, [clearTimers, setPhase]);

  const end = useCallback(() => {
    if (phaseRef.current !== "listening") return;
    clearTimers();
    playKey("up");
    if (performance.now() - startedAt.current < 700) {
      setPhase("idle");
      setHeard("");
      setTooShort(true);
      return;
    }
    setHeard(SCENARIOS[indexRef.current].ask);
    setPhase("thinking");
    timers.current.push(window.setTimeout(() => setPhase("answered"), 1000));
  }, [clearTimers, setPhase]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    // Measured now, when it resizes, and when the window does, so the pretend screen is never left at an old size.
    const measure = () => setScale(el.clientWidth / CANVAS.w);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  // Side by side, the answer stack is exactly as tall as the pretend window, so their top and bottom edges line up.
  useEffect(() => {
    const el = windowRef.current;
    if (!el) return;
    const wide = window.matchMedia("(min-width: 1280px)");
    const measure = () => setStackHeight(wide.matches ? el.offsetHeight : 540);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    wide.addEventListener("change", measure);
    return () => {
      ro.disconnect();
      wide.removeEventListener("change", measure);
    };
  }, []);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => (inView.current = entry.isIntersecting), { threshold: 0.35 });
    io.observe(el);

    const down = new Set<string>();
    const onDown = (e: KeyboardEvent) => {
      if (!inView.current || e.repeat) return;
      const name = e.code.startsWith("Control") ? "c" : e.code.startsWith("Alt") ? "a" : null;
      if (!name) return;
      if (name === "a") e.preventDefault();
      down.add(name);
      if (down.size === 2) begin();
    };
    const onUp = (e: KeyboardEvent) => {
      const name = e.code.startsWith("Control") ? "c" : e.code.startsWith("Alt") ? "a" : null;
      if (!name) return;
      down.delete(name);
      end();
    };
    const onBlur = () => {
      down.clear();
      if (phaseRef.current === "listening") reset();
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      io.disconnect();
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
      clearTimers();
    };
  }, [begin, end, reset, clearTimers]);

  const pick = (i: number) => {
    indexRef.current = i;
    setIndex(i);
    reset();
  };

  const answered = phase === "answered";
  const Screen = scenario.Screen;
  const cardWrap = "mx-3 mb-3 md:absolute md:mx-0 md:mb-0 md:w-[300px] md:left-[var(--cx)] md:top-[var(--cy)]";

  return (
    <section id="demo" ref={sectionRef} className="px-3 py-6 sm:px-4">
      <motion.div ref={stageRef} style={stageStyle} className="relative mx-auto max-w-[1400px] overflow-hidden rounded-[32px] bg-buddy-wash px-4 pb-12 pt-14 transition-colors duration-500 [background-image:radial-gradient(rgba(29,29,31,0.12)_1.2px,transparent_1.6px)] [background-size:22px_22px] animate-dots sm:rounded-[44px] sm:px-8 sm:pb-16 sm:pt-20">
        <div className="mx-auto mb-10 max-w-2xl text-center">
          <SplitHeading text="Go on, ask it something." className="font-display text-[clamp(2rem,4.6vw,3.8rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-ink" />
          <SubText className="mx-auto mt-4 max-w-md text-balance text-[clamp(0.95rem,1.4vw,1.15rem)] leading-snug text-ink-2">
            This is a pretend screen. The real Wiser does the same thing on yours.
          </SubText>
        </div>

        {/* The pretend screen and the way to ask on the left; on a wide screen the stack of answer shapes sits beside them. */}
        <div className="mx-auto grid max-w-[1320px] gap-12 xl:grid-cols-[minmax(0,1fr)_440px] xl:items-start xl:gap-10">
          <div className="min-w-0">
            <div ref={windowRef} className="mx-auto w-full max-w-[980px] overflow-hidden rounded-[26px] border border-white/80 bg-white shadow-[0_40px_80px_-30px_rgba(29,29,31,0.45)]">
              <div className="flex items-center gap-4 border-b border-hairline bg-[#f4f5f7] px-4 py-2.5">
                <div className="flex gap-1.5" aria-hidden="true">
                  <span className="size-3 rounded-full bg-[#ff5f57]" />
                  <span className="size-3 rounded-full bg-[#febc2e]" />
                  <span className="size-3 rounded-full bg-[#28c840]" />
                </div>
                <div role="tablist" aria-label="Pick a screen" className="relative mx-auto flex gap-1 rounded-xl bg-black/6 p-1">
                  {SCENARIOS.map((s, i) => (
                    <button
                      key={s.id}
                      type="button"
                      role="tab"
                      aria-selected={i === index}
                      onClick={() => pick(i)}
                      className="relative rounded-lg px-3.5 py-1.5 text-[13px] font-medium text-ink"
                    >
                      {i === index && <motion.span layoutId="demo-tab" transition={spring} className="absolute inset-0 rounded-lg bg-white shadow-sm" />}
                      <span className="relative">{s.tab}</span>
                    </button>
                  ))}
                </div>
                <span className="hidden w-[54px] sm:block" aria-hidden="true" />
              </div>

              <div className="relative" style={{ "--cx": scenario.cardPos.left, "--cy": scenario.cardPos.top } as React.CSSProperties}>
                <div ref={canvasRef} className="relative aspect-[8/5] w-full overflow-hidden">
                  <div
                    className="absolute left-0 top-0 origin-top-left"
                    style={{ width: CANVAS.w, height: CANVAS.h, transform: `scale(${scale})`, opacity: scale ? 1 : 0 }}
                  >
                    <AnimatePresence mode="wait" initial={false}>
                      <motion.div key={scenario.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} className="absolute inset-0">
                        <Screen on={answered} inserted={inserted ? EMAIL_DRAFT : undefined} />
                      </motion.div>
                    </AnimatePresence>

                    <motion.div
                      initial={false}
                      animate={phase === "idle" ? { left: 690, top: 440 } : { left: scenario.cursor[0], top: scenario.cursor[1] }}
                      transition={{ type: "spring", stiffness: 70, damping: 18 }}
                      className="absolute z-10"
                    >
                      <svg viewBox="0 0 20 22" className="size-9 -rotate-12 drop-shadow-[0_3px_4px_rgba(29,29,31,0.4)]" aria-hidden="true">
                        <path d="M2 1.5 18 10.2l-7.2 1.9L7.6 20 2 1.5Z" style={{ fill: "var(--buddy)", paintOrder: "stroke" }} stroke="white" strokeWidth="2.6" strokeLinejoin="round" />
                      </svg>
                      <span className="absolute left-8 top-8 rounded-full bg-buddy px-3 py-1 text-[15px] font-semibold text-white shadow-md">You</span>
                    </motion.div>
                  </div>
                </div>

                <AnimatePresence mode="wait">
                  {answered && (
                    <div key={scenario.id} className={cardWrap}>
                      <AnswerCard data={scenario.card} inserted={inserted} onInsert={() => setInserted(true)} />
                    </div>
                  )}
                </AnimatePresence>
              </div>

              <div className="flex min-h-[3.4rem] items-center gap-3 border-t border-hairline bg-[#fafafb] px-5 py-3 text-[14px] text-ink-2" aria-live="polite">
                <Volume2 className={cn("size-4 shrink-0", answered ? "text-buddy" : "text-ink-3")} />
                <AnimatePresence mode="wait" initial={false}>
                  <motion.p key={answered ? "say" : "idle"} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className={answered ? "font-medium text-ink" : ""}>
                    {answered ? scenario.say : "Wiser answers out loud, and shows it here."}
                  </motion.p>
                </AnimatePresence>
              </div>
            </div>

            <div className="mx-auto mt-8 flex max-w-md flex-col items-center gap-3">
              <div className="flex h-10 min-w-[16rem] items-center justify-center rounded-full bg-white/80 px-5 text-[15px] shadow-[0_2px_10px_-4px_rgba(29,29,31,0.2)]">
                {heard ? (
                  <span className="font-medium text-ink">
                    {heard}
                    {phase === "listening" && <span className="ml-0.5 inline-block h-[1em] w-[2px] translate-y-[2px] animate-pulse bg-ink" />}
                  </span>
                ) : (
                  <span className="text-ink-3">{phase === "thinking" ? "…" : `Say: "${scenario.ask}"`}</span>
                )}
              </div>

              <div className="relative">
                {phase === "idle" && <GlowEffect colors={["#ff6b6b", "#c28be8", "#5b7cf0", "#5ec8a0"]} mode="rotate" blur="medium" duration={5} scale={1.07} className="rounded-full" />}
              <motion.button
                type="button"
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  begin();
                }}
                onPointerUp={end}
                onPointerCancel={reset}
                onKeyDown={(e) => {
                  if (e.key === " " || e.key === "Enter") {
                    e.preventDefault();
                    if (!e.repeat) begin();
                  }
                }}
                onKeyUp={(e) => {
                  if (e.key === " " || e.key === "Enter") end();
                }}
                whileTap={{ scale: 0.97 }}
                transition={spring}
                className={cn(
                  "relative flex h-16 touch-none select-none items-center gap-3 rounded-full px-8 text-[17px] font-semibold text-white shadow-[0_14px_24px_-8px_rgba(29,29,31,0.45)] transition-colors duration-150",
                  phase === "listening" ? "bg-buddy" : "bg-ink",
                )}
              >
                {phase === "listening" ? <Bars /> : <Mic className="size-5" strokeWidth={2.3} />}
                {phase === "listening" ? "Listening…" : phase === "thinking" ? "Thinking…" : answered ? "Hold to ask again" : "Hold to ask"}
              </motion.button>
              </div>

              <p className="min-h-5 text-balance text-center text-[13.5px] text-ink-2">
                {tooShort ? "Hold a little longer and say it out loud." : "Hold the button, or press Control and Option on your keyboard."}
              </p>
            </div>
          </div>

          <div className="mx-auto flex w-full max-w-[520px] flex-col xl:max-w-none">
            <AnswerStack height={stackHeight} className="bg-white/55 ring-1 ring-white/80 shadow-[0_30px_60px_-34px_rgba(29,29,31,0.45)]" />
            {/* Under the stack, like the controls under the pretend window; above it when the columns stack. */}
            <div className="mt-8 text-center max-xl:order-first max-xl:mb-6 max-xl:mt-0">
              <SplitHeading text="Answers shaped like the answer." className="mx-auto max-w-[9.4em] font-display text-[clamp(1.6rem,2.2vw,2.2rem)] font-semibold leading-[1.08] tracking-[-0.025em] text-ink xl:text-[1.75rem]" />
              <p className="mx-auto mt-3 max-w-sm text-balance text-[14.5px] leading-snug text-ink-2">
                {"Steps, tables, charts, drafts, changes, plans. Wiser picks the shape, and you copy it or put it where you're working."}
              </p>
              <p className="mt-4 text-[13.5px] text-ink-3">Scroll inside the stack, or click a card.</p>
            </div>
          </div>
        </div>
      </motion.div>
    </section>
  );
}
