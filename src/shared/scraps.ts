/**
 * Shared types, category look metadata, and pure search / Morning Thread helpers
 * for Wiser's Kami-inspired "Scraps" second brain.
 */

export const SCRAP_CATEGORIES = ['idea', 'inspo', 'to-read', 'to-do', 'fix', 'quote'] as const
export type ScrapCategory = (typeof SCRAP_CATEGORIES)[number]

export interface ScrapCategoryMeta {
  id: ScrapCategory
  label: string
  singular: string
  /** Hue of the category's small marker (low chroma, so the board stays calm). */
  hue: number
}

export const SCRAP_CATEGORY_META: Record<ScrapCategory, ScrapCategoryMeta> = {
  idea: { id: 'idea', label: 'Ideas', singular: 'Idea', hue: 70 },
  inspo: { id: 'inspo', label: 'Inspiration', singular: 'Inspiration', hue: 20 },
  'to-read': { id: 'to-read', label: 'To read', singular: 'To read', hue: 235 },
  'to-do': { id: 'to-do', label: 'To do', singular: 'To do', hue: 150 },
  fix: { id: 'fix', label: 'Fixes', singular: 'Fix', hue: 300 },
  quote: { id: 'quote', label: 'Quotes', singular: 'Quote', hue: 190 }
}

export interface ScrapItem {
  id: string
  /** Unix ms when saved. */
  at: number
  category: ScrapCategory
  title: string
  /** Wiser's take: what they meant and what it was about, in its own words. */
  note: string
  /** What they actually said (or typed), word for word: kept as it was, never tidied. */
  said?: string
  /** App in front when captured (e.g. "Safari", "Code"). */
  sourceApp?: string
  /** The web page it was saved from (on this Mac only; the server only ever sees its site). */
  url?: string
  /** Relative filename inside userData/scraps/ when captured with a circled region/screen crop. */
  imageFile?: string
  /** Their voice saying it, in userData/scraps/ (on this Mac only), and how long it runs. */
  audioFile?: string
  audioMs?: number
  /** Hydrated data URL for Hub / overlay rendering (never written into scraps.json). */
  imageDataUrl?: string
}

/** Compact scrap metadata sent with each question so Wiser can recall older scraps naturally. */
export interface ScrapSummary {
  id: string
  at: number
  category: ScrapCategory
  title: string
  note: string
  hasImage?: boolean
}

export interface MorningThread {
  id: string
  /** Local YYYY-MM-DD key so it refreshes cleanly day-to-day. */
  dateKey: string
  /** Signature of recent scrap IDs so adding new scraps can evolve the thread. */
  signature: string
  generatedAt: number
  title: string
  summary: string
  /** Prompt handed straight to the Ask pill if the user clicks "Explore with buddy". */
  prompt: string
  scrapIds: string[]
}

export function isScrapCategory(value: unknown): value is ScrapCategory {
  return typeof value === 'string' && SCRAP_CATEGORIES.includes(value as ScrapCategory)
}

/** Lightweight local category inference when saving a quick typed scrap directly in Hub. */
export function inferScrapCategory(text: string): ScrapCategory {
  const normalized = text.trim().toLowerCase()
  if (/\b(todo|to-do|remember to|buy|call|email|send|fix tomorrow|need to|task)\b/.test(normalized)) return 'to-do'
  if (/\b(https?:\/\/|article|read|essay|paper|blog|watch|video|podcast|book)\b/.test(normalized)) return 'to-read'
  if (/\b(bug|error|stack|fix|timeout|crash|exception|css|config)\b/.test(normalized)) return 'fix'
  if (/^["'“‘]|—\s*[a-z]/i.test(text.trim()) || /\bquote\b/.test(normalized)) return 'quote'
  if (/\b(design|inspo|color|font|layout|jacket|photo|style|aesthetic|ui)\b/.test(normalized)) return 'inspo'
  return 'idea'
}

export function localDayKey(timestampMs: number): string {
  const date = new Date(timestampMs)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function scrapSignature(scraps: readonly Pick<ScrapItem, 'id'>[]): string {
  return `${scraps.length}:${scraps.slice(0, 6).map((scrap) => scrap.id).join(',')}`
}

/** Matches multi-word search queries across title, note, category, and source app. */
export function matchesScrapSearch(scrap: Pick<ScrapItem, 'title' | 'note' | 'said' | 'category' | 'sourceApp'>, query: string): boolean {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const meta = SCRAP_CATEGORY_META[scrap.category]
  const haystack = [scrap.title, scrap.note, scrap.said, scrap.category, meta.label, scrap.sourceApp].filter(Boolean).join('\n').toLowerCase()
  return words.every((word) => haystack.includes(word))
}

/** The thread shown before (or without) the server's: plain words about the newest scraps, never invented detail. */
export function buildFallbackThread(scraps: readonly ScrapItem[], now: number): MorningThread | null {
  if (scraps.length === 0) return null
  const recent = scraps.slice(0, 5)
  const newest = recent[0]!

  const title = newest.title
  let summary = `You saved this ${savedWhen(now - newest.at)}.`
  let prompt = `Look at my saved note "${newest.title}" (${newest.note}) and suggest one small next step.`
  let scrapIds = [newest.id]

  if (recent.length >= 2) {
    const partner = recent.find((scrap) => scrap.category !== newest.category) ?? recent[1]!
    summary = `You saved this ${savedWhen(now - newest.at)}. It might go with "${partner.title}".`
    prompt = `I saved "${newest.title}" (${newest.note}) and "${partner.title}" (${partner.note}). Is there a way to combine them? One idea or next step.`
    scrapIds = [newest.id, partner.id]
  }

  return { id: `local-${localDayKey(now)}`, dateKey: localDayKey(now), signature: scrapSignature(scraps), generatedAt: now, title, summary, prompt, scrapIds }
}

export function savedWhen(ageMs: number): string {
  const hours = Math.floor(ageMs / 3_600_000)
  if (hours < 1) return 'a few minutes ago'
  if (hours < 24) return hours === 1 ? 'an hour ago' : `${hours} hours ago`
  const days = Math.floor(hours / 24)
  return days === 1 ? 'yesterday' : `${days} days ago`
}

/** "https://www.amazon.in/dp/…" → "amazon.in": what a scrap's link is called on its card, and all the server sees of it. */
export function linkSite(link: string): string {
  try {
    return new URL(link).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}
