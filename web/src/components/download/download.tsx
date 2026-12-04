"use client";

import { motion } from "motion/react";
import Image from "next/image";
import { DownloadButton } from "@/components/download-button";
import { SplitHeading } from "@/components/motion/split-heading";
import { SubText } from "@/components/motion/sub-text";
import { useStageScale } from "@/components/motion/use-stage-scale";
import { RELEASES_URL } from "@/lib/buddies";
import { useOS, useRelease } from "@/lib/release";

const SLIPS = [
  {
    title: "On a Mac",
    text: "Wiser isn't notarized yet. The first time you open it, macOS stops it: go to System Settings, Privacy & Security, scroll down and click Open Anyway. (On macOS 14 and older, right-click Wiser and choose Open instead.)",
    tilt: -2,
  },
  {
    title: "On Windows (beta)",
    text: "Less tested than the Mac build. The installer isn't code-signed yet. If SmartScreen shows up, click More info, then Run anyway.",
    tilt: 1.6,
  },
  {
    title: "Two permissions on Mac",
    text: "Accessibility, so the hotkey works. Screen Recording, so Wiser can see your screen. Restart Wiser after you allow Screen Recording.",
    tilt: -1.4,
  },
];

const spring = { type: "spring", stiffness: 260, damping: 22, mass: 0.9 } as const;

export function Download() {
  const [stageRef, stageStyle] = useStageScale();
  const os = useOS();
  const release = useRelease();

  const mac = release?.macArm ?? RELEASES_URL;
  const macIntel = release?.macIntel ?? RELEASES_URL;
  const win = release?.win ?? RELEASES_URL;
  const links = "mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[15px] text-ink-2";
  const linkClass = "font-medium text-ink underline decoration-ink/25 underline-offset-4 transition-colors hover:decoration-ink";

  return (
    <section id="download" className="px-3 py-6 sm:px-4">
      <motion.div
        ref={stageRef}
        style={stageStyle}
        className="relative mx-auto max-w-[1400px] overflow-hidden rounded-[32px] bg-[#eef0f4] sm:rounded-[44px]"
      >
        <Image src="/images/hero.png" alt="" fill sizes="1400px" className="object-cover object-bottom" />
        <div aria-hidden="true" className="absolute inset-x-0 top-0 h-[60%] bg-gradient-to-b from-[#eef0f4] via-[#eef0f4]/85 to-transparent" />

        <div className="relative z-10 grid items-center gap-12 px-5 pb-10 pt-16 sm:px-10 sm:pt-24 lg:grid-cols-[1.05fr_0.95fr] lg:px-16">
          <div>
            <SplitHeading text="Ready when you are." className="justify-start font-display text-[clamp(2.2rem,4.3vw,4rem)] font-semibold leading-[1.02] tracking-[-0.035em] text-ink" />
            <SubText className="mt-5 max-w-md text-[clamp(1rem,1.4vw,1.2rem)] leading-snug text-ink-2">
              Free, for Mac. Windows is a beta. Hold Control and Option, and ask.
            </SubText>
            <p className="mt-4 max-w-md text-[13.5px] leading-snug text-ink-3">
              Free means Google&apos;s free AI tier for now: Google may use what Wiser sends it to improve its products, and answers slow down when the
              free quota runs out. <a className="underline underline-offset-2" href="#privacy">What leaves your computer</a>.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              {(os === "mac" || os === "other") && <DownloadButton size="lg" href={mac} label="Download for Mac" />}
              {(os === "win" || os === "other") && <DownloadButton size="lg" href={win} label="Download for Windows" className={os === "other" ? "bg-white !text-ink [&_span]:!bg-ink [&_span]:!text-white" : undefined} />}
            </div>
            <p className={links}>
              {os === "mac" && (
                <>
                  <a className={linkClass} href={macIntel}>Intel Mac</a>
                  <a className={linkClass} href={win}>Windows</a>
                </>
              )}
              {os === "win" && (
                <>
                  <a className={linkClass} href={mac}>Mac (Apple silicon)</a>
                  <a className={linkClass} href={macIntel}>Mac (Intel)</a>
                </>
              )}
              {os === "other" && <span>Open this page on your computer to install.</span>}
              {release?.version && <span className="text-ink-3">Latest: {release.version}</span>}
            </p>
          </div>

          <motion.figure
            initial={{ opacity: 0, y: 40, rotate: 6 }}
            whileInView={{ opacity: 1, y: 0, rotate: 2.4 }}
            whileHover={{ rotate: 0, y: -6 }}
            viewport={{ once: true, margin: "-10% 0px" }}
            transition={spring}
            className="relative mx-auto w-full max-w-[34rem]"
          >
            <span aria-hidden="true" className="absolute -top-3 left-1/2 z-10 h-6 w-28 -translate-x-1/2 -rotate-2 rounded-[3px] bg-buddy/45" />
            <Image
              src="/images/real/welcome.webp"
              alt="Wiser's first-run welcome screen, where you pick your buddy"
              width={1960}
              height={1296}
              sizes="(min-width: 1024px) 34rem, 90vw"
              className="rounded-[22px] bg-white shadow-[0_40px_70px_-28px_rgba(29,29,31,0.55)] ring-1 ring-white"
            />
            <figcaption className="mt-3 text-center text-[13px] text-ink-2">What you&apos;ll see the first time you open it.</figcaption>
          </motion.figure>
        </div>

        <div className="relative z-10 grid gap-6 px-5 pb-12 pt-6 sm:px-10 md:grid-cols-3 lg:px-16 lg:pb-16 lg:pt-24">
          {SLIPS.map((slip, i) => (
            <motion.article
              key={slip.title}
              initial={{ opacity: 0, y: 36, rotate: slip.tilt * 2 }}
              whileInView={{ opacity: 1, y: 0, rotate: slip.tilt }}
              whileHover={{ rotate: 0, y: -6 }}
              viewport={{ once: true, margin: "-8% 0px" }}
              transition={{ ...spring, delay: i * 0.1 }}
              className="relative rounded-[22px] bg-white p-6 shadow-[0_24px_40px_-20px_rgba(10,10,20,0.55)]"
            >
              <span aria-hidden="true" className="absolute -top-3 left-1/2 h-6 w-24 -translate-x-1/2 rounded-[3px] bg-buddy/40" />
              <h3 className="font-display text-[1.35rem] font-semibold leading-tight tracking-[-0.02em] text-ink">{slip.title}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink-2">{slip.text}</p>
            </motion.article>
          ))}
        </div>
      </motion.div>
    </section>
  );
}
