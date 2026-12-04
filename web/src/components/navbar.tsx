"use client";

import { AnimatePresence, motion, useMotionValueEvent, useScroll } from "motion/react";
import { Menu, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useBuddy } from "@/components/buddy-provider";
import { DownloadButton } from "@/components/download-button";
import { Magnetic } from "@/components/ui/magnetic";
import { TextRoll } from "@/components/ui/text-roll";
import { cn } from "@/lib/utils";

const LINKS = [
  { label: "Watch", href: "#watch" },
  { label: "Try it", href: "#demo" },
  { label: "What it does", href: "#what" },
  { label: "Buddies", href: "#buddies" },
  { label: "Privacy", href: "#privacy" },
];

const spring = { type: "spring", stiffness: 380, damping: 32, mass: 0.7 } as const;

const noopSubscribe = () => () => {};
const isMacSnapshot = () => /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);

function useHotkeys() {
  const [keys, setKeys] = useState({ control: false, option: false });
  useEffect(() => {
    const keyFor = (e: KeyboardEvent) => (e.code.startsWith("Control") ? "control" : e.code.startsWith("Alt") ? "option" : null);
    const set = (e: KeyboardEvent, value: boolean) => {
      const k = keyFor(e);
      if (k) setKeys((prev) => (prev[k] === value ? prev : { ...prev, [k]: value }));
    };
    const down = (e: KeyboardEvent) => set(e, true);
    const up = (e: KeyboardEvent) => set(e, false);
    const blur = () => setKeys({ control: false, option: false });
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);
  return keys;
}

function MiniKey({ label, pressed }: { label: string; pressed: boolean }) {
  return (
    <span
      data-pressed={pressed}
      className="grid h-7 min-w-8 place-items-center rounded-md border border-hairline bg-white px-1.5 text-[12px] font-semibold text-ink-2 shadow-[0_2px_0_rgba(29,29,31,0.15)] transition-all duration-75 data-[pressed=true]:translate-y-[2px] data-[pressed=true]:border-buddy data-[pressed=true]:bg-buddy-wash data-[pressed=true]:text-buddy data-[pressed=true]:shadow-none"
    >
      {label}
    </span>
  );
}

function NavKeys({ control, option }: { control: boolean; option: boolean }) {
  const mac = useSyncExternalStore(noopSubscribe, isMacSnapshot, () => true);
  const listening = control && option;
  return (
    <div className="hidden items-center gap-1.5 lg:flex" title={mac ? "Hold Control + Option" : "Hold Ctrl + Alt"}>
      <MiniKey label={mac ? "⌃" : "Ctrl"} pressed={control} />
      <MiniKey label={mac ? "⌥" : "Alt"} pressed={option} />
      <AnimatePresence initial={false}>
        {listening && (
          <motion.span
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: 30, opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={spring}
            className="flex h-4 items-center justify-center gap-[3px] overflow-hidden"
            aria-hidden="true"
          >
            {[0, 1, 2, 3].map((i) => (
              <motion.span
                key={i}
                className="w-[3px] rounded-full bg-buddy"
                animate={{ height: ["25%", "100%", "40%", "85%", "25%"] }}
                transition={{ duration: 0.8, repeat: Infinity, delay: i * 0.1, ease: "easeInOut" }}
              />
            ))}
          </motion.span>
        )}
      </AnimatePresence>
    </div>
  );
}

function Logo({ listening }: { listening: boolean }) {
  const { buddy, next } = useBuddy();

  return (
    <div className="flex items-center gap-1">
      <motion.button
        type="button"
        aria-label={`Meet another buddy. Right now it's ${buddy.name}.`}
        onClick={next}
        whileHover={{ rotate: -8, scale: 1.12 }}
        whileTap={{ scale: 0.88 }}
        transition={spring}
        className="relative size-9 shrink-0 cursor-pointer rounded-full outline-offset-2"
      >
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={buddy.id}
            initial={{ scale: 0.4, rotate: -24, opacity: 0 }}
            animate={listening ? { scale: 1.2, rotate: [0, -12, 12, -8, 8, 0], opacity: 1 } : { scale: 1, rotate: 0, opacity: 1 }}
            exit={{ scale: 0.4, rotate: 24, opacity: 0 }}
            transition={listening ? { scale: spring, rotate: { duration: 0.7, repeat: Infinity, ease: "easeInOut" } } : spring}
            className="absolute inset-0"
          >
            <Image src={buddy.sticker} alt="" width={72} height={72} className="size-9 object-contain drop-shadow-[0_2px_3px_rgba(29,29,31,0.25)]" priority />
          </motion.span>
        </AnimatePresence>
      </motion.button>
      <Link href="/" className="rounded-lg px-1.5 py-1 font-display text-[22px] font-semibold tracking-tight text-ink">
        Wiser
      </Link>
    </div>
  );
}

export function Navbar() {
  const [hovered, setHovered] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [compact, setCompact] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const { scrollY, scrollYProgress } = useScroll();
  const keys = useHotkeys();
  // The links are sections of the home page: from any other page (a policy), they go back to it first.
  const isHome = usePathname() === "/";
  const sectionHref = (href: string): string => (isHome ? href : `/${href}`);

  useEffect(() => {
    const ids = LINKS.map((l) => l.href.slice(1));
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && setActive("#" + e.target.id)),
      { rootMargin: "-45% 0px -50% 0px" },
    );
    ids.forEach((id) => {
      const el = document.getElementById(id);
      if (el) io.observe(el);
    });
    return () => io.disconnect();
  }, []);

  useMotionValueEvent(scrollY, "change", (y) => {
    setScrolled(y > 8);
    setCompact(y > 140);
  });

  return (
    <motion.header
      initial={{ y: -80, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={spring}
      className="fixed inset-x-0 top-3 z-50 px-4 sm:top-4"
    >
      <motion.nav
        aria-label="Main"
        initial={false}
        animate={{ maxWidth: compact ? 880 : 1100 }}
        transition={{ type: "spring", stiffness: 220, damping: 28 }}
        className={cn(
          "relative mx-auto rounded-2xl border bg-white/90 backdrop-blur-xl transition-[box-shadow,border-color] duration-300",
          scrolled ? "border-hairline shadow-[0_10px_30px_-12px_rgba(29,29,31,0.25)]" : "border-white/70 shadow-[0_2px_8px_-4px_rgba(29,29,31,0.12)]",
        )}
      >
        <div className="flex h-14 items-center justify-between pl-3 pr-2">
          <Logo listening={keys.control && keys.option} />

          <ul className="hidden items-center md:flex" onMouseLeave={() => setHovered(null)}>
            {LINKS.map((link) => (
              <li key={link.href} className="relative">
                <a
                  href={sectionHref(link.href)}
                  onMouseEnter={() => setHovered(link.href)}
                  onFocus={() => setHovered(link.href)}
                  onBlur={() => setHovered(null)}
                  className="relative z-10 block rounded-xl px-3.5 py-2 text-sm font-medium text-ink"
                >
                  {hovered === link.href ? (
                    <TextRoll key={`${link.href}-roll`} duration={0.32} getEnterDelay={(i) => i * 0.018} getExitDelay={(i) => i * 0.018 + 0.12}>
                      {link.label}
                    </TextRoll>
                  ) : (
                    link.label
                  )}
                </a>
                {hovered === link.href && (
                  <motion.span layoutId="nav-pill" transition={spring} className="absolute inset-0 rounded-xl bg-buddy-wash" />
                )}
                {active === link.href && (
                  <motion.span layoutId="nav-dot" transition={spring} className="absolute -bottom-0.5 left-1/2 size-1.5 -translate-x-1/2 rounded-full bg-buddy" />
                )}
              </li>
            ))}
          </ul>

          <div className="flex items-center gap-3">
            <NavKeys control={keys.control} option={keys.option} />
            <div className="hidden sm:block">
              <Magnetic intensity={0.35} range={150}>
                <DownloadButton href={sectionHref("#download")} />
              </Magnetic>
            </div>
            <button
              type="button"
              aria-label={open ? "Close menu" : "Open menu"}
              aria-expanded={open}
              onClick={() => setOpen((v) => !v)}
              className="grid size-10 place-items-center rounded-xl text-ink hover:bg-buddy-wash md:hidden"
            >
              {open ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {open && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={spring}
              className="overflow-hidden md:hidden"
            >
              <ul className="flex flex-col gap-1 border-t border-hairline p-2">
                {LINKS.map((link) => (
                  <li key={link.href}>
                    <a
                      href={sectionHref(link.href)}
                      onClick={() => setOpen(false)}
                      className="block rounded-xl px-3 py-3 text-base font-medium text-ink active:bg-buddy-wash"
                    >
                      {link.label}
                    </a>
                  </li>
                ))}
                <li className="mt-1 px-1 pb-1">
                  <DownloadButton href={sectionHref("#download")} className="flex-1 justify-between" />
                </li>
              </ul>
            </motion.div>
          )}
        </AnimatePresence>
      <motion.span aria-hidden="true" style={{ scaleX: scrollYProgress }} className="absolute inset-x-5 -bottom-px h-[2px] origin-left rounded-full bg-buddy" />
      </motion.nav>
    </motion.header>
  );
}
