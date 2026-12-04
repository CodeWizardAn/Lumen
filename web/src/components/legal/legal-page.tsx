import Link from "next/link";
import { POLICY_PAGES } from "@/lib/business";

/** One plain, readable page for the policies: a title, the date-led text, and the other policies under it. */
export function LegalPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-[720px] px-4 pb-24 pt-32 sm:px-6">
      <h1 className="font-display text-[clamp(2.2rem,6vw,3.2rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-ink">{title}</h1>
      <div className="legal mt-8">{children}</div>
      <nav aria-label="Policies" className="mt-16 flex flex-wrap gap-x-5 gap-y-2 border-t border-hairline pt-6 text-sm text-ink-2">
        <Link href="/" className="hover:text-ink">Wiser</Link>
        {POLICY_PAGES.map((page) => (
          <Link key={page.href} href={page.href} className="hover:text-ink">
            {page.label}
          </Link>
        ))}
      </nav>
    </main>
  );
}

/** A policy document's HTML (from the repository's Markdown, built in lib/policies.ts). */
export function PolicyBody({ html }: { html: string }) {
  return <div dangerouslySetInnerHTML={{ __html: html }} />;
}
