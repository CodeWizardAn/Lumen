"use client";

import { useReducedMotion } from "motion/react";
import Image from "next/image";
import { SubText } from "@/components/motion/sub-text";
import { SplitHeading } from "@/components/motion/split-heading";
import { StirFeatures, useCard, type StirFeature } from "@/components/ui/stir-features";
import { AskVignette, DictationVignette, MarksVignette, PicturesVignette, TidyVignette } from "@/components/what/vignettes";

/**
 * What else lives next to the cursor, as a bento of small working demos (ui/stir-features). Each demo plays
 * while its card is on screen, and its loop is the card's: it stops when you scroll past.
 */

/** Runs one of the site's own vignettes on the card's clock. */
function Live({ Vignette, className }: { Vignette: (props: { run: boolean }) => React.ReactNode; className?: string }) {
  const { inView } = useCard();
  const still = useReducedMotion();
  return (
    <div aria-hidden="true" className={className ?? "relative h-[15rem] w-full"}>
      <Vignette run={inView && !still} />
    </div>
  );
}

const FEATURES: StirFeature[] = [
  {
    id: "pictures",
    title: "It draws how it works.",
    description: "Ask how something works and Wiser draws it beside your cursor while it explains: a diagram that builds step by step, or a 3D model you can turn. Say what to change, and the picture changes.",
    hue: 85,
    wide: true,
    preview: <Live Vignette={PicturesVignette} className="relative h-[15.5rem] w-full" />,
  },
  {
    id: "dictation",
    title: "Talk, and it types.",
    description: "Hold right Option and speak. Clean text lands wherever your cursor is. Double-tap to go hands-free.",
    hue: 25,
    preview: <Live Vignette={DictationVignette} />,
  },
  {
    id: "marks",
    title: "It points at the problem.",
    description: "Circles, arrows and handwritten notes appear on your screen, timed to its voice.",
    hue: 300,
    preview: <Live Vignette={MarksVignette} />,
  },
  {
    id: "tidy",
    title: "Tidy a folder, with an undo.",
    description: "Wiser plans the tidy on a card. Nothing moves until you say Tidy, nothing gets deleted, and Undo puts it all back.",
    hue: 155,
    preview: <Live Vignette={TidyVignette} />,
  },
  {
    id: "ask",
    title: "Type it, if you can't talk.",
    description: "Press ⌃⇧Space and ask in writing. The answer comes back as a card, not out loud.",
    hue: 245,
    preview: <Live Vignette={AskVignette} />,
  },
];

export function What() {
  return (
    <section id="what" className="relative isolate overflow-hidden px-4 py-24 sm:px-6 sm:py-32">
      <Image
        src="/images/what.jpeg"
        alt=""
        fill
        sizes="100vw"
        quality={80}
        className="animate-drift -z-10 hidden object-cover [mask-image:linear-gradient(to_bottom,transparent,black_14%,black_86%,transparent)] md:block"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 md:hidden [mask-image:linear-gradient(to_bottom,transparent,black_8%,black_92%,transparent)]"
        style={{
          backgroundImage:
            "radial-gradient(75% 11% at 0% 12%, rgba(255,110,100,0.5), transparent), radial-gradient(80% 12% at 0% 46%, rgba(255,170,130,0.45), transparent), radial-gradient(80% 10% at 0% 82%, rgba(190,140,255,0.5), transparent), radial-gradient(75% 11% at 100% 28%, rgba(90,125,245,0.5), transparent), radial-gradient(80% 12% at 100% 62%, rgba(120,170,250,0.45), transparent), radial-gradient(75% 10% at 100% 94%, rgba(95,215,175,0.5), transparent)",
        }}
      />
      <div className="mx-auto max-w-[1100px]">
        <div className="mx-auto mb-12 max-w-2xl text-center">
          <SplitHeading text="It does things, too." className="font-display text-[clamp(2rem,4.6vw,3.8rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-ink" />
          <SubText className="mx-auto mt-4 max-w-md text-balance text-[clamp(0.95rem,1.4vw,1.15rem)] leading-snug text-ink-2">{"Answering is just the start. Here's what else lives next to your cursor."}</SubText>
        </div>
        {/* Two columns: the container stays under Stir's three-column width; the first card spans both. */}
        <StirFeatures features={FEATURES} className="mx-auto max-w-[880px]" />
      </div>
    </section>
  );
}
