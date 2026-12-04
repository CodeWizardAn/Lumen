"use client";

import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { TextShimmer } from "@/components/ui/text-shimmer";
import { playKey, playListen } from "@/lib/key-sound";
import { cn } from "@/lib/utils";

type KeyName = "control" | "option";

const isMacSnapshot = () => /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
const noopSubscribe = () => () => {};

function Bars() {
  return (
    <span className="flex h-4 items-center gap-[3px]" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => (
        <motion.span
          key={i}
          className="w-[3px] rounded-full bg-buddy"
          animate={{ height: ["25%", "100%", "40%", "85%", "25%"] }}
          transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.11, ease: "easeInOut" }}
        />
      ))}
    </span>
  );
}

function Key({ symbol, word, pressed, onDown, onUp }: { symbol?: string; word: string; pressed: boolean; onDown: () => void; onUp: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      data-pressed={pressed}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        onDown();
      }}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onKeyDown={(e) => e.preventDefault()}
      className={cn(
        "relative flex h-[4.5rem] w-[6.6rem] touch-none select-none flex-col justify-between rounded-2xl border border-hairline bg-white p-3 text-left text-ink outline-offset-4 sm:h-[5.4rem] sm:w-[8.4rem]",
        "shadow-[0_6px_0_rgba(29,29,31,0.16),0_18px_24px_-10px_rgba(29,29,31,0.3)] transition-[transform,box-shadow,background-color,border-color] duration-75",
        "data-[pressed=true]:translate-y-[5px] data-[pressed=true]:border-buddy data-[pressed=true]:bg-buddy-wash data-[pressed=true]:shadow-[0_1px_0_rgba(29,29,31,0.16),0_6px_10px_-6px_rgba(29,29,31,0.3)]",
      )}
    >
      <span className={cn("self-end text-2xl leading-none transition-colors duration-75 sm:text-[1.7rem]", pressed && "text-buddy")}>{symbol ?? " "}</span>
      <span className="text-[13px] font-semibold leading-none text-ink-2 sm:text-[15px]">{word}</span>
    </button>
  );
}

export function HotkeyPad() {
  const mac = useSyncExternalStore(noopSubscribe, isMacSnapshot, () => true);
  const [down, setDown] = useState<Record<KeyName, boolean>>({ control: false, option: false });
  const state = useRef(down);
  const rootRef = useRef<HTMLDivElement>(null);
  const visible = useRef(true);
  const [nudge, setNudge] = useState(false);

  const set = useCallback((key: KeyName, value: boolean, sound = true) => {
    if (state.current[key] === value) return;
    state.current = { ...state.current, [key]: value };
    setDown(state.current);
    if (!sound) return;
    playKey(value ? "down" : "up");
    if (value && state.current.control && state.current.option) playListen();
  }, []);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => (visible.current = entry.isIntersecting), { threshold: 0.1 });
    io.observe(el);

    const nameFor = (e: KeyboardEvent): KeyName | null => (e.code.startsWith("Control") ? "control" : e.code.startsWith("Alt") ? "option" : null);
    const onDown = (e: KeyboardEvent) => {
      const key = nameFor(e);
      if (!key || e.repeat || !visible.current) return;
      if (key === "option") e.preventDefault();
      set(key, true);
    };
    const onUp = (e: KeyboardEvent) => {
      const key = nameFor(e);
      if (key) set(key, false, visible.current);
    };
    const release = () => {
      set("control", false, false);
      set("option", false, false);
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", release);
    return () => {
      io.disconnect();
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", release);
    };
  }, [set]);

  useEffect(() => {
    let off: number | undefined;
    const id = window.setInterval(() => {
      if (!visible.current || state.current.control || state.current.option) return;
      setNudge(true);
      off = window.setTimeout(() => setNudge(false), 1000);
    }, 7000);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(off);
    };
  }, []);

  const listening = down.control && down.option;

  return (
    <div ref={rootRef} className="flex flex-col items-center gap-4">
      <div className="flex items-center gap-3 sm:gap-4">
        <Key symbol={mac ? "⌃" : undefined} word={mac ? "control" : "ctrl"} pressed={down.control || nudge} onDown={() => set("control", true)} onUp={() => set("control", false)} />
        <span aria-hidden="true" className="text-2xl font-medium text-ink-3">+</span>
        <Key symbol={mac ? "⌥" : undefined} word={mac ? "option" : "alt"} pressed={down.option || nudge} onDown={() => set("option", true)} onUp={() => set("option", false)} />
      </div>

      <div className="flex h-6 items-center text-[15px] text-ink-2" aria-live="polite">
        <AnimatePresence mode="wait" initial={false}>
          {listening ? (
            <motion.span key="listening" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} className="flex items-center gap-2.5 font-medium text-ink">
              <Bars />
              Listening. Go on, ask anything.
            </motion.span>
          ) : (
            <motion.span key="hint" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>
              <TextShimmer duration={3} spread={3} className="text-[15px] [--base-color:rgba(29,29,31,0.55)] [--base-gradient-color:#1d1d1f]">
                Hold both and talk. Try it on your keyboard.
              </TextShimmer>
            </motion.span>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
