import type { AnswerCard } from './ipc'

/**
 * What Wiser keeps of what you did with it, on this Mac only: the questions you asked and what it answered,
 * the words you dictated, and what it did on your screen. The history window (src/renderer/dashboard.ts) lists it.
 * No screenshots are kept here, and no audio unless they switched on "Keep a recording of each dictation" (off by
 * by default; a recording cannot have secrets masked). What someone says or types is stored as text with secrets masked.
 */

export type ActivityKind = 'ask' | 'dictation' | 'action'

export interface ActivityEntry {
  id: string
  /** Unix ms. */
  at: number
  kind: ActivityKind
  /** An ask: spoken, or typed in silent mode. */
  via?: 'voice' | 'typed'
  /** What they said or typed (a dictation: the words it wrote). */
  heard?: string
  /** What Wiser said back. */
  said?: string
  /** The cards of the answer, in the order they came. */
  cards?: AnswerCard[]
  /** What Wiser did on the screen, one short line each (never what it typed). */
  did?: string[]
  /** The question could not be answered: why, in a few words. */
  failed?: string
  /**
   * How long the recording of what they dictated is, in ms. Only present when they switched "Keep a recording of each
   * dictation" on in Settings (off by default). See "Dictation recordings" in docs/PRODUCT.md; the Hub shows a player for an entry that has it.
   */
  audioMs?: number
  /** Saved audio file name in the history audio folder on disk. */
  audioFile?: string
  /**
   * An ask that continued a conversation: the id of the conversation's first ask. Absent on the first ask of one (its
   * own id is the conversation's) and on everything else. The server says which questions continued (DirectAnswer.continues).
   */
  thread?: string
}

export const DAY_MS = 86_400_000

export function wordCount(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0
}

/** A card as plain text: for searching the history and for copying. */
export function cardPlainText(card: AnswerCard): string {
  const parts: string[] = [card.title]
  switch (card.kind) {
    case 'steps':
      parts.push(...card.steps, ...(card.answer ? [card.answer] : []))
      break
    case 'table':
      parts.push(card.columns.join('\t'), ...card.rows.map((row) => row.join('\t')))
      break
    case 'chart':
      parts.push(...card.labels, ...card.series.map((series) => series.name))
      break
    case 'draft':
    case 'reply':
      parts.push(card.text)
      break
    case 'diff':
      parts.push(card.before, card.after)
      break
    case 'notes':
      parts.push(...card.points, ...card.flashcards.flatMap((flashcard) => [flashcard.front, flashcard.back]))
      break
    case 'plan':
      parts.push(...card.steps, ...(card.result ? [card.result] : []))
      break
    case 'diagram':
    case 'scene':
      parts.push(...card.steps)
      break
    case 'organize':
      parts.push(card.folderLabel, ...card.groups.map((group) => group.name))
      break
    case 'scrap':
      parts.push(card.note, ...(card.sourceApp ? [card.sourceApp] : []))
      break
  }
  return parts.filter(Boolean).join('\n')
}

/** Everything searchable about an entry. */
export function entryText(entry: ActivityEntry): string {
  return [entry.heard, entry.said, entry.failed, ...(entry.did ?? []), ...(entry.cards ?? []).map(cardPlainText)].filter(Boolean).join('\n')
}

export function matchesSearch(entry: ActivityEntry, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const text = entryText(entry).toLowerCase()
  return words.every((word) => text.includes(word))
}

export type ActivityFilter = 'all' | ActivityKind

export function matchesFilter(entry: ActivityEntry, filter: ActivityFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'action') return entry.kind === 'action' || Boolean(entry.did?.length)
  return entry.kind === filter
}

/** The conversation an entry belongs to: its first ask's id (an entry not in one is its own). */
export function threadOf(entry: ActivityEntry): string {
  return entry.thread ?? entry.id
}

/**
 * Entries as conversations: each item is one conversation's entries, oldest first (a dictation or a run of steps is an
 * item of its own), and the items newest first by their latest entry, which is when the conversation last moved.
 */
export function threadsOf(entries: readonly ActivityEntry[]): ActivityEntry[][] {
  const byThread = new Map<string, ActivityEntry[]>()
  for (const entry of [...entries].sort((a, b) => a.at - b.at)) {
    const key = threadOf(entry)
    const thread = byThread.get(key)
    if (thread) thread.push(entry)
    else byThread.set(key, [entry])
  }
  return [...byThread.values()].sort((a, b) => b.at(-1)!.at - a.at(-1)!.at)
}

export interface DayGroup {
  /** "Today", "Yesterday", or "Mon 3 Nov". */
  label: string
  entries: ActivityEntry[]
}

function startOfDay(time: number): number {
  const day = new Date(time)
  day.setHours(0, 0, 0, 0)
  return day.getTime()
}

/** Newest first, under a heading for each day (in the viewer's own calendar). */
export function groupByDay(entries: ActivityEntry[], now: number): DayGroup[] {
  const today = startOfDay(now)
  const groups: DayGroup[] = []
  for (const entry of [...entries].sort((a, b) => b.at - a.at)) {
    const day = startOfDay(entry.at)
    const daysAgo = Math.round((today - day) / DAY_MS)
    const label =
      daysAgo <= 0 ? 'Today' : daysAgo === 1 ? 'Yesterday' : new Date(entry.at).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', ...(daysAgo > 300 ? { year: 'numeric' } : {}) })
    const last = groups.at(-1)
    if (last && last.label === label) last.entries.push(entry)
    else groups.push({ label, entries: [entry] })
  }
  return groups
}

export interface ActivityStats {
  questions: number
  pictures: number
  dictatedWords: number
  actions: number
}

/** The last seven days, in numbers anyone can check against the list. */
export function activityStats(entries: ActivityEntry[], now: number): ActivityStats {
  const since = startOfDay(now) - 6 * DAY_MS
  const recent = entries.filter((entry) => entry.at >= since)
  return {
    questions: recent.filter((entry) => entry.kind === 'ask').length,
    pictures: recent.filter((entry) => entry.cards?.some((card) => card.kind === 'diagram' || card.kind === 'scene')).length,
    dictatedWords: recent.filter((entry) => entry.kind === 'dictation').reduce((total, entry) => total + wordCount(entry.heard ?? ''), 0),
    actions: recent.reduce((total, entry) => total + (entry.did?.length ?? 0), 0)
  }
}

/** How a card is named: on the card itself, in the Hub's list, the menu bar's Today's cards and saved notes. */
export const CARD_KIND_NAMES: Record<AnswerCard['kind'], string> = {
  steps: 'Steps',
  table: 'Table',
  chart: 'Chart',
  draft: 'Draft',
  diff: 'Change',
  notes: 'Notes',
  reply: 'Answer',
  organize: 'Tidy up',
  plan: 'Plan',
  diagram: 'Diagram',
  scene: '3D model',
  scrap: 'Saved'
}
