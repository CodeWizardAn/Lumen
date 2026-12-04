import { readFileSync } from "node:fs";
import { join } from "node:path";
import { marked } from "marked";

/**
 * The policy pages are the Markdown files at the top of the repository (PRIVACY.md, TERMS.md, REFUNDS.md), read when
 * the site is built, so the website and the repository never say different things. Prices come from the server's own
 * settings (server/wrangler.toml), so the Pricing page can't disagree with what the server charges.
 */

const REPOSITORY = join(process.cwd(), "..");

export type PolicyDocument = "PRIVACY.md" | "TERMS.md" | "REFUNDS.md";

/** The document's title (its first heading) and the rest of it as HTML. */
export function readPolicy(file: PolicyDocument): { title: string; html: string } {
  const markdown = readFileSync(join(REPOSITORY, file), "utf8");
  const heading = /^#\s+(.+)$/m.exec(markdown);
  const body = heading ? markdown.replace(heading[0], "") : markdown;
  return { title: heading?.[1]?.trim() ?? file, html: marked.parse(body, { async: false, gfm: true }) };
}

/** The `[vars]` the server runs with, as written in server/wrangler.toml (KEY = "value" lines; comments skipped). */
function serverVars(): Map<string, string> {
  const toml = readFileSync(join(REPOSITORY, "server", "wrangler.toml"), "utf8");
  const vars = new Map<string, string>();
  for (const line of toml.split("\n")) {
    const match = /^([A-Z][A-Z0-9_]*)\s*=\s*"([^"]*)"\s*(?:#.*)?$/.exec(line.trim());
    if (match) vars.set(match[1]!, match[2]!);
  }
  return vars;
}

export interface Pricing {
  /** Whether Pro is on sale (PAYMENTS). */
  onSale: boolean;
  /** Whether the free plan's daily limits apply (FREE_LIMITS; off while testing). */
  limitsOn: boolean;
  /** "₹199". */
  proPrice: string;
  proDays: number;
  freeQuestions: number;
  freeDiagrams: number;
  free3d: number;
}

/** What the server charges and gives, with the same defaults the server falls back on (server/src/payments.ts). */
export function readPricing(): Pricing {
  const vars = serverVars();
  const number = (key: string, fallback: number): number => {
    const value = Number(vars.get(key));
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  const paise = number("PRO_PRICE_PAISE", 19_900);
  return {
    onSale: vars.get("PAYMENTS")?.trim().toLowerCase() !== "off",
    limitsOn: vars.get("FREE_LIMITS")?.trim().toLowerCase() !== "off",
    proPrice: `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`,
    proDays: number("PRO_DAYS", 30),
    freeQuestions: number("FREE_QUESTIONS_PER_DAY", 10),
    freeDiagrams: number("FREE_DIAGRAMS_PER_DAY", 2),
    free3d: number("FREE_3D_PER_DAY", 1),
  };
}
