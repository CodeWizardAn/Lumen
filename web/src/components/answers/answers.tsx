"use client";

import { AnimatePresence, motion } from "motion/react";
import { Check, ChartColumn, Copy, CornerDownLeft, GitCompareArrows, ListChecks, PenLine, Sigma, Table2, type LucideIcon } from "lucide-react";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { FoldStack, type FoldCard } from "@/components/ui/fold-stack";
import { cn } from "@/lib/utils";

/**
 * Every answer Wiser can give, as a stack of its own cards: the same shapes, hues and round buttons as the
 * app's cards. Scroll inside the window and the next card unfolds as the current one folds away.
 */

const hue = (h: number) => ({ "--h": h }) as CSSProperties;

/** A header icon on a flat tint of the card's hue (all hues share one lightness, so any set sits together). */
function Tint({ h, Icon }: { h: number; Icon: LucideIcon }) {
  return (
    <span style={hue(h)} className="grid size-full place-items-center bg-[oklch(0.93_0.042_var(--h))] text-[oklch(0.47_0.13_var(--h))]">
      <Icon strokeWidth={2} />
    </span>
  );
}

/** What kind of answer it is, on the right of a folded card. */
function Kind({ children }: { children: ReactNode }) {
  return <span className="text-[12.5px] font-medium text-(--fold-muted)">{children}</span>;
}

/** A round button: ink for the main action, white for the rest. It says what it did, then goes back. */
function Pill({ label, done, icon, primary }: { label: string; done?: string; icon: ReactNode; primary?: boolean }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!shown) return;
    const id = window.setTimeout(() => setShown(false), 1600);
    return () => window.clearTimeout(id);
  }, [shown]);
  return (
    <button
      type="button"
      onClick={() => setShown(true)}
      className={cn(
        "inline-flex h-9 items-center overflow-hidden rounded-full px-4 text-[13.5px] font-medium outline-none transition-[scale,background-color] duration-200 active:scale-95 focus-visible:ring-2 focus-visible:ring-[oklch(0.55_0.2_272)] focus-visible:ring-offset-2",
        primary ? "bg-[#0a0a0a] text-white hover:bg-[#27272a]" : "bg-white text-[#18181b] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.1)] hover:bg-[#f4f4f5]",
      )}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={shown ? "done" : "rest"}
          initial={{ opacity: 0, y: 6, filter: "blur(3px)" }}
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          exit={{ opacity: 0, y: -6, filter: "blur(3px)" }}
          transition={{ duration: 0.18 }}
          className="inline-flex items-center gap-2 whitespace-nowrap"
        >
          {shown ? <Check className="size-4" strokeWidth={2.3} /> : icon}
          {shown ? (done ?? label) : label}
        </motion.span>
      </AnimatePresence>
    </button>
  );
}

const ICON = "size-4";

/** Every card's content sits in a column with its actions under it. */
function Body({ children, actions }: { children: ReactNode; actions: ReactNode }) {
  return (
    <div className="flex flex-col gap-3.5 pt-1">
      {children}
      <div className="flex flex-wrap gap-2">{actions}</div>
    </div>
  );
}

function Solution() {
  const steps = ["Differentiate: f′(x) = 3x² − 12x + 9", "Set it to zero: x = 1 or x = 3", "f″(1) = −6 < 0, so x = 1 is a maximum"];
  return (
    <Body
      actions={
        <>
          <Pill primary label="Copy working" done="Copied" icon={<Copy className={ICON} strokeWidth={2} />} />
          <Pill label="Mark (b)" done="Marked" icon={<Check className={ICON} strokeWidth={2} />} />
        </>
      }
    >
      <ol className="grid gap-2">
        {steps.map((step, i) => (
          <li key={step} className="grid grid-cols-[22px_1fr] gap-2.5 text-[14px] leading-snug text-[#3f3f46]">
            <span style={hue(300)} className="mt-px grid size-[22px] place-items-center rounded-full bg-[oklch(0.93_0.042_var(--h))] text-[12px] font-semibold text-[oklch(0.47_0.13_var(--h))]">
              {i + 1}
            </span>
            {step}
          </li>
        ))}
      </ol>
      <p className="flex items-baseline gap-3 border-t border-black/[0.07] pt-3">
        <span className="text-[26px] font-semibold leading-none tracking-[-0.035em] tabular-nums">5</span>
        <span className="text-[13.5px] text-(--fold-muted)">Answer: option (b)</span>
      </p>
    </Body>
  );
}

function Chart() {
  const bars = [
    { q: "Q1", v: 12 },
    { q: "Q2", v: 15 },
    { q: "Q3", v: 14 },
    { q: "Q4", v: 19 },
  ];
  return (
    <Body
      actions={
        <>
          <Pill primary label="Copy image" done="Copied" icon={<Copy className={ICON} strokeWidth={2} />} />
          <Pill label="Save PNG" done="Saved" icon={<Check className={ICON} strokeWidth={2} />} />
        </>
      }
    >
      <div className="flex h-[132px] items-end gap-3 border-b border-black/[0.07] px-1">
        {bars.map((bar, i) => (
          <div key={bar.q} className="flex flex-1 flex-col items-center gap-1.5">
            <span className="text-[12px] font-semibold tabular-nums text-[#18181b]">{bar.v}</span>
            <span
              className={cn("w-full rounded-t-[8px]", i === 3 ? "bg-[oklch(0.6_0.13_155)]" : "bg-[oklch(0.86_0.07_155)]")}
              style={{ height: `${(bar.v / 20) * 92}px` }}
            />
          </div>
        ))}
      </div>
      <div className="-mt-1.5 flex gap-3 px-1 text-[12px] text-(--fold-muted)">
        {bars.map((bar) => (
          <span key={bar.q} className="flex-1 text-center">
            {bar.q}
          </span>
        ))}
      </div>
    </Body>
  );
}

function Draft() {
  return (
    <Body
      actions={
        <>
          <Pill primary label="Insert here" done="Inserted" icon={<CornerDownLeft className={ICON} strokeWidth={2} />} />
          <Pill label="Copy" done="Copied" icon={<Copy className={ICON} strokeWidth={2} />} />
        </>
      }
    >
      <p className="text-[14px] leading-relaxed text-[#3f3f46]">
        Hi Ravi,
        <br />
        <br />
        Thursday at 4 works for me. I&apos;ll bring the Q4 numbers and we can go through the pricing deck together.
        <br />
        <br />
        See you then,
        <br />
        Yash
      </p>
    </Body>
  );
}

function Change() {
  const lines = [
    { t: "for (const item of items) {", add: false },
    { t: "  total += item.price * item.qty", add: false },
    { t: "}", add: false },
    { t: "return total", add: true },
  ];
  return (
    <Body
      actions={
        <>
          <Pill primary label="Apply in Code" done="Applied" icon={<Check className={ICON} strokeWidth={2.2} />} />
          <Pill label="Copy new" done="Copied" icon={<Copy className={ICON} strokeWidth={2} />} />
        </>
      }
    >
      <pre className="overflow-x-auto rounded-[14px] bg-[#f6f6f7] py-2 font-mono text-[12.5px] leading-[1.7] text-[#27272a] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.05)]">
        {lines.map((line) => (
          <div key={line.t} className={cn("relative whitespace-pre pl-8 pr-3", line.add && "bg-[oklch(0.95_0.05_155)]")}>
            {line.add && <span className="absolute left-3.5 font-medium text-[oklch(0.5_0.13_155)]">+</span>}
            {line.t}
          </div>
        ))}
      </pre>
      <p className="text-[13.5px] text-(--fold-muted)">The loop never gave the total back. One line fixes it.</p>
    </Body>
  );
}

function Table() {
  const rows = [
    ["Free", "5 / day", "₹0"],
    ["Plus", "100 / day", "₹299"],
    ["Team", "Unlimited", "₹899"],
  ];
  return (
    <Body
      actions={
        <>
          <Pill primary label="Paste into sheet" done="Pasted" icon={<CornerDownLeft className={ICON} strokeWidth={2} />} />
          <Pill label="Copy" done="Copied" icon={<Copy className={ICON} strokeWidth={2} />} />
        </>
      }
    >
      <div className="overflow-hidden rounded-[14px] border border-black/[0.07] text-[13.5px] tabular-nums">
        <div className="grid grid-cols-[1fr_1fr_auto] bg-[#f4f4f5] px-3 py-2 text-[12.5px] text-(--fold-muted)">
          <span>Plan</span>
          <span>Questions</span>
          <span className="text-right">Per month</span>
        </div>
        {rows.map((row) => (
          <div key={row[0]} className="grid grid-cols-[1fr_1fr_auto] border-t border-black/[0.07] px-3 py-2 text-[#3f3f46]">
            <span className="font-medium text-[#18181b]">{row[0]}</span>
            <span>{row[1]}</span>
            <span className="text-right">{row[2]}</span>
          </div>
        ))}
      </div>
    </Body>
  );
}

function Plan() {
  const steps = [
    { t: "Open Calendar", state: "done" },
    { t: "Find Thursday, 4 pm", state: "done" },
    { t: "Create “Pricing deck review”", state: "now" },
    { t: "Invite ravi@northwind.in", state: "next" },
  ] as const;
  return (
    <Body actions={<Pill primary label="Go: do 4 steps" done="Started" icon={<Check className={ICON} strokeWidth={2.2} />} />}>
      <ul style={hue(330)} className="-mx-2 grid gap-0.5">
        {steps.map((step, i) => (
          <li
            key={step.t}
            className={cn(
              "grid grid-cols-[22px_1fr] items-center gap-2.5 rounded-xl px-2 py-1.5 text-[14px]",
              step.state === "now" ? "bg-[oklch(0.965_0.02_var(--h))] text-[#18181b]" : "text-[#3f3f46]",
            )}
          >
            <span
              className={cn(
                "grid size-[22px] place-items-center rounded-full text-[11.5px] font-semibold tabular-nums",
                step.state === "done" && "bg-[oklch(0.47_0.13_var(--h))] text-white",
                step.state === "now" && "text-[oklch(0.47_0.13_var(--h))] shadow-[inset_0_0_0_1.5px_oklch(0.47_0.13_var(--h))]",
                step.state === "next" && "text-(--fold-muted) shadow-[inset_0_0_0_1.5px_rgb(0_0_0/0.12)]",
              )}
            >
              {step.state === "done" ? <Check className="size-3" strokeWidth={3} /> : i + 1}
            </span>
            <span className={step.state === "done" ? "text-(--fold-muted)" : undefined}>{step.t}</span>
          </li>
        ))}
      </ul>
      <p className="text-[13px] leading-snug text-(--fold-muted)">Nothing happens until you press Go. Stop it any time from this card.</p>
    </Body>
  );
}

const CARDS: FoldCard[] = [
  { id: "chart", title: "Revenue by quarter", icon: <Tint h={155} Icon={ChartColumn} />, meta: <Kind>Chart</Kind>, content: <Chart /> },
  { id: "solution", title: "Local maximum of f(x)", icon: <Tint h={300} Icon={Sigma} />, meta: <Kind>Solution</Kind>, content: <Solution /> },
  { id: "draft", title: "Reply to Ravi", icon: <Tint h={245} Icon={PenLine} />, meta: <Kind>Draft</Kind>, content: <Draft /> },
  { id: "change", title: "Return the total", icon: <Tint h={40} Icon={GitCompareArrows} />, meta: <Kind>Change</Kind>, content: <Change /> },
  { id: "table", title: "Compare the plans", icon: <Tint h={190} Icon={Table2} />, meta: <Kind>Table</Kind>, content: <Table /> },
  { id: "plan", title: "Book the 4 pm slot", icon: <Tint h={330} Icon={ListChecks} />, meta: <Kind>Plan</Kind>, content: <Plan /> },
];

/** The stack of every shape an answer takes. The demo puts it beside the pretend screen. */
export function AnswerStack({ height = 560, className }: { height?: number; className?: string }) {
  // Opens on the Solution, with a chart folded above it and a draft below.
  return <FoldStack cards={CARDS} height={height} defaultIndex={1} label="Every kind of answer Wiser gives" className={className} />;
}
