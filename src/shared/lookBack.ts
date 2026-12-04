import type { ActivityEntry } from './activity'
import { conversationsOf, conversationSummary, type ConversationSummary } from './conversations'
import { DICTATION_MEMORY_WINDOW_MS, type DictationExcerpt } from './dictationMemory'

/**
 * Wiser looking back through everything kept on this Mac for what a question is about.
 *
 * The newest few dictations go with every question, and the server knows its newest conversations; the rest (months
 * of them, kept forever by default) stays here. When a question is asked, its words are matched against all of it,
 * and only the few past conversations and dictations that plainly match go with it: "what did I dictate about the
 * invoice in October?" finds it, while nothing of the history goes anywhere for a question that matches none of it.
 *
 * Matching is by words, weighted by how rare each is in their own history (BM25): "what", "the" and "dictate" are
 * everywhere and count for next to nothing; "invoice" or "Bernoulli" in a few places count for a lot. No word list.
 */

export interface LookBack {
  conversations: ConversationSummary[]
  dictations: DictationExcerpt[]
}

/** The best few of each: enough to answer from, few enough to read in a glance. */
export const MAX_LOOK_BACK_CONVERSATIONS = 4
export const MAX_LOOK_BACK_DICTATIONS = 4
const MAX_DICTATION_CHARACTERS = 400
/**
 * A match is sent only on a rare word: one in at most about a quarter of their history (it weighs 1.2 or more; a word
 * in half of it weighs about 0.7, one in a single item of forty about 4). Common words add up to nothing on their
 * own, however many of them match ("what is on my screen").
 */
const MIN_RARE_WEIGHT = 1.2
/** Words this short say little ("is", "it", "a"). */
const MIN_WORD_LENGTH = 2
/** A dictation shorter than this is not worth matching ("ok thanks"). */
const MIN_DICTATION_WORDS = 6
const K1 = 1.2
const B = 0.75

interface Item {
  kind: 'conversation' | 'dictation'
  at: number
  words: string[]
  conversation?: ConversationSummary
  dictation?: DictationExcerpt
}

export function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= MIN_WORD_LENGTH)
}

/**
 * The past conversations and dictations that match `question`, best first; null when none plainly does.
 * `include`: what they let Wiser look back at (Settings). The newest dictations already go with every question, and
 * `currentConversation` is the one being had, so neither is sent again.
 */
export function lookBack(
  question: string,
  entries: readonly ActivityEntry[],
  now: number,
  include: { conversations: boolean; dictations: boolean },
  currentConversation: string | null = null
): LookBack | null {
  const asked = [...new Set(wordsOf(question))]
  if (!asked.length || (!include.conversations && !include.dictations)) return null
  const items: Item[] = []
  if (include.conversations) {
    for (const conversation of conversationsOf(entries)) {
      if (conversation.id === currentConversation) continue
      const text = [conversation.title, ...conversation.entries.flatMap((entry) => [entry.heard ?? '', entry.said ?? '', ...(entry.cards ?? []).map((card) => card.title ?? '')])].join(' ')
      items.push({ kind: 'conversation', at: conversation.endedAt, words: wordsOf(text), conversation: conversationSummary(conversation) })
    }
  }
  if (include.dictations) {
    for (const entry of entries) {
      if (entry.kind !== 'dictation' || !entry.heard || now - entry.at <= DICTATION_MEMORY_WINDOW_MS) continue
      const words = wordsOf(entry.heard)
      if (words.length < MIN_DICTATION_WORDS) continue
      items.push({ kind: 'dictation', at: entry.at, words, dictation: { at: entry.at, text: shorten(entry.heard.replace(/\s+/g, ' ').trim()) } })
    }
  }
  if (!items.length) return null

  // How many items each word is in, across all of it: the rarer, the more a match on it means.
  const documentFrequency = new Map<string, number>()
  for (const item of items) for (const word of new Set(item.words)) documentFrequency.set(word, (documentFrequency.get(word) ?? 0) + 1)
  const weight = (word: string): number => {
    const frequency = documentFrequency.get(word) ?? 0
    return Math.log(1 + (items.length - frequency + 0.5) / (frequency + 0.5))
  }
  const averageLength = items.reduce((sum, item) => sum + item.words.length, 0) / items.length

  const scored = items.flatMap((item) => {
    const counts = new Map<string, number>()
    for (const word of item.words) counts.set(word, (counts.get(word) ?? 0) + 1)
    let score = 0
    let rarest = 0
    for (const word of asked) {
      const count = counts.get(word)
      if (!count) continue
      const rarity = weight(word)
      rarest = Math.max(rarest, rarity)
      score += (rarity * count * (K1 + 1)) / (count + K1 * (1 - B + (B * item.words.length) / averageLength))
    }
    return rarest >= MIN_RARE_WEIGHT ? [{ item, score }] : []
  })
  scored.sort((a, b) => b.score - a.score || b.item.at - a.item.at)

  const conversations = scored.filter(({ item }) => item.kind === 'conversation').slice(0, MAX_LOOK_BACK_CONVERSATIONS).map(({ item }) => item.conversation!)
  const dictations = scored.filter(({ item }) => item.kind === 'dictation').slice(0, MAX_LOOK_BACK_DICTATIONS).map(({ item }) => item.dictation!)
  if (!conversations.length && include.conversations) {
    const asksAboutPast = /\b(what|which|repeat|tell|show)\b.*\b(question|ask|asked|previous|earlier|before|last time)\b|\b(last|previous|earlier)\s+(question|ask|prompt)\b/i.test(
      question
    )
    if (asksAboutPast) {
      const recent = items
        .filter((item) => item.kind === 'conversation')
        .sort((a, b) => b.at - a.at)
        .slice(0, MAX_LOOK_BACK_CONVERSATIONS)
        .map((item) => item.conversation!)
      if (recent.length) return { conversations: recent, dictations }
    }
  }
  return conversations.length || dictations.length ? { conversations, dictations } : null
}

function shorten(text: string): string {
  return text.length > MAX_DICTATION_CHARACTERS ? `${text.slice(0, MAX_DICTATION_CHARACTERS - 1)}…` : text
}
