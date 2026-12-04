"use client";

import { motion } from "motion/react";
import { ArrowRight, Download } from "lucide-react";
import { BorderTrail } from "@/components/ui/border-trail";
import { RELEASES_URL } from "@/lib/buddies";
import { cn } from "@/lib/utils";

const spring = { type: "spring", stiffness: 380, damping: 32, mass: 0.7 } as const;

export function DownloadButton({ className, size = "md", label = "Download", href = RELEASES_URL }: { className?: string; size?: "md" | "lg"; label?: string; href?: string }) {
  const large = size === "lg";
  return (
    <motion.a
      href={href}
      whileHover="hover"
      whileTap={{ scale: 0.96 }}
      transition={spring}
      className={cn(
        "relative inline-flex items-center gap-2.5 rounded-xl bg-ink font-semibold text-white shadow-[0_12px_16px_-4px_rgba(29,29,31,0.22)]",
        large ? "h-12 pl-6 pr-2 text-base" : "h-10 pl-4 pr-1.5 text-sm",
        className,
      )}
    >
      <BorderTrail size={44} className="bg-gradient-to-r from-[#ff6b6b] via-[#c28be8] to-[#5ec8a0]" transition={{ repeat: Infinity, duration: 3.6, ease: "linear" }} />
      {label}
      <span className={cn("relative grid place-items-center overflow-hidden rounded-lg bg-white text-ink", large ? "size-8" : "size-7")}>
        <motion.span variants={{ hover: { y: "-140%" } }} transition={spring} className="absolute">
          <ArrowRight className="size-4" strokeWidth={2.4} />
        </motion.span>
        <motion.span initial={{ y: "140%" }} variants={{ hover: { y: 0 } }} transition={spring} className="absolute">
          <Download className="size-4" strokeWidth={2.4} />
        </motion.span>
      </span>
    </motion.a>
  );
}
