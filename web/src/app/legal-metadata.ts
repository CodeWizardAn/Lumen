import type { Metadata } from "next";
import { isBusinessReady } from "@/lib/business";

/** A policy page's metadata: kept out of search engines until the business details are filled in (lib/business.ts). */
export function legalMetadata(title: string, description: string): Metadata {
  return { title: `${title} · Wiser`, description, ...(isBusinessReady() ? {} : { robots: { index: false, follow: false } }) };
}
