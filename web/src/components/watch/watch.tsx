"use client";

import { motion } from "motion/react";
import { ExternalLink } from "lucide-react";
import { SplitHeading } from "@/components/motion/split-heading";
import { SubText } from "@/components/motion/sub-text";
import { useStageScale } from "@/components/motion/use-stage-scale";
import { DEMO_DRIVE_FILE_ID, DEMO_VIDEO_URL } from "@/lib/buddies";

const spring = { type: "spring", stiffness: 260, damping: 22, mass: 0.9 } as const;

/**
 * The recorded demo, played by Google Drive's own player. The player loads only when the section
 * comes near the screen, so the top of the page stays light.
 */
export function Watch() {
  const [stageRef, stageStyle] = useStageScale();

  if (!DEMO_DRIVE_FILE_ID) return null;

  return (
    <section id="watch" className="px-3 py-6 sm:px-4">
      <motion.div ref={stageRef} style={stageStyle} className="mx-auto max-w-[1400px] overflow-hidden rounded-[32px] bg-[#eef0f4] px-4 pb-16 pt-14 sm:rounded-[44px] sm:px-8 sm:pb-24 sm:pt-20">
        <div className="mx-auto mb-10 max-w-2xl text-center">
          <SplitHeading text="See it on a real screen." className="font-display text-[clamp(2rem,4.6vw,3.8rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-ink" />
          <SubText className="mx-auto mt-4 max-w-xl text-balance text-[clamp(0.95rem,1.4vw,1.15rem)] leading-snug text-ink-2">
            {"Three minutes of Wiser on a real screen: explaining, drawing, 3D, dictation and the Hub, recorded as it happened."}
          </SubText>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 36 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-10% 0px" }}
          transition={spring}
          className="relative mx-auto aspect-video w-full max-w-[1040px] overflow-hidden rounded-[22px] bg-ink shadow-[0_28px_48px_-22px_rgba(29,29,31,0.45)]"
        >
          <iframe
            className="absolute inset-0 size-full"
            src={`https://drive.google.com/file/d/${DEMO_DRIVE_FILE_ID}/preview`}
            title="Wiser demo"
            allow="autoplay; fullscreen"
            allowFullScreen
            loading="lazy"
          />
        </motion.div>

        <p className="mt-5 text-center text-[15px] text-ink-2">
          <a href={DEMO_VIDEO_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 underline decoration-ink/30 underline-offset-4 transition-colors hover:decoration-ink">
            Open the video in Google Drive
            <ExternalLink className="size-3.5" />
          </a>
        </p>
      </motion.div>
    </section>
  );
}
