"use client";

import { motion } from "motion/react";
import Image from "next/image";
import { useBuddy } from "@/components/buddy-provider";
import { RELEASES_URL } from "@/lib/buddies";
import { isBusinessReady, POLICY_PAGES } from "@/lib/business";

const LINKS = [
  { label: "Watch", href: "#watch" },
  { label: "Try it", href: "#demo" },
  { label: "What it does", href: "#what" },
  { label: "Buddies", href: "#buddies" },
  { label: "Privacy", href: "#privacy" },
  { label: "Download", href: "#download" },
  { label: "Releases", href: RELEASES_URL },
  // The policies join once who runs Wiser is filled in (lib/business.ts); until then they are unlisted drafts.
  ...(isBusinessReady() ? POLICY_PAGES : []),
];

const letter = { type: "spring", stiffness: 260, damping: 14, mass: 0.8 } as const;

function Wordmark() {
  return (
    <motion.p
      aria-hidden="true"
      initial="hidden"
      whileInView="shown"
      viewport={{ once: true, amount: 0.5 }}
      transition={{ staggerChildren: 0.08 }}
      className="flex select-none font-display text-[clamp(6rem,24vw,19rem)] font-semibold leading-[0.8] tracking-[-0.06em] text-buddy/90"
    >
      {"Wiser".split("").map((ch, i) => (
        <motion.span
          key={i}
          variants={{
            hidden: { y: "60%", opacity: 0, rotate: i % 2 ? 8 : -8, scale: 0.7 },
            shown: { y: 0, opacity: 1, rotate: 0, scale: 1, transition: letter },
          }}
          whileHover={{ y: "-8%", rotate: i % 2 ? 5 : -5, scale: 1.06, transition: { type: "spring", stiffness: 400, damping: 12 } }}
          className="inline-block cursor-default"
        >
          <motion.span
            className="inline-block"
            animate={{ y: ["0%", "-2.5%", "0%"] }}
            transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut", delay: 1.2 + i * 0.25 }}
          >
            {ch}
          </motion.span>
        </motion.span>
      ))}
    </motion.p>
  );
}

export function Footer() {
  const { buddy, next } = useBuddy();

  return (
    <footer className="overflow-hidden px-6 pb-10 pt-16 sm:px-10">
      <div className="mx-auto max-w-[1100px]">
        <nav aria-label="Footer" className="flex flex-wrap justify-center gap-x-7 gap-y-2 text-[15px] font-medium text-ink">
          {LINKS.map((l) => (
            <a key={l.label} href={l.href} className="underline decoration-transparent underline-offset-4 transition-colors hover:decoration-ink">
              {l.label}
            </a>
          ))}
        </nav>

        <div className="relative mt-10 flex items-end justify-center">
          <motion.button
            type="button"
            onClick={next}
            aria-label={`Meet another buddy. Right now it's ${buddy.name}.`}
            whileHover={{ rotate: -10, scale: 1.1 }}
            whileTap={{ scale: 0.9 }}
            className="absolute -top-4 left-[calc(50%+7.5rem)] z-10 hidden size-20 cursor-pointer sm:block md:left-[calc(50%+11rem)] md:size-28"
          >
            <Image src={buddy.sticker} alt="" width={200} height={200} className="size-full object-contain drop-shadow-[0_8px_10px_rgba(29,29,31,0.28)]" />
          </motion.button>
          <Wordmark />
        </div>

        <div className="mt-10 flex justify-center border-t border-hairline pt-6 text-[13.5px] text-ink-2">
          <p>Made by Yash Jaiswal. MIT licensed.</p>
        </div>
      </div>
    </footer>
  );
}
