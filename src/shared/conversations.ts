import { CARD_KIND_NAMES, cardPlainText, threadsOf, type ActivityEntry } from './activity'
import type { AnswerCard } from './ipc'

/**
 * Conversations with Wiser, as the memory keeps them: every question of one conversation together (the server says
 * which questions continued the one before, see ActivityEntry.thread), titled by the question that started it. The
 * Hub shows them, the vault writes each as a linked note (src/main/conversationNote.ts), and a short summary of each is
 * what Wiser looks through when they ask about something talked about before (look_through_saves).
 */

export interface Conversation {
  /** The first ask's id. */
  id: string
  startedAt: number
  /** When it last moved on. */
  endedAt: number
  title: string
  /** Its asks, oldest first. */
  entries: ActivityEntry[]
}

/** What Wiser is given of a past conversation to find it by: never the whole of it, just enough to know what it was. */
export interface ConversationSummary {
  id: string
  /** When it last moved on, Unix ms. */
  at: number
  title: string
  /** How many questions it had. */
  count: number
  /** The questions after the first (the title), newest last. */
  questions: string[]
  /** What Wiser said last, shortened. */
  said: string
  /** What it showed ("Diagram “Two Sum hash map”"). */
  shown: string[]
}

export const MAX_CONVERSATION_TITLE = 80
export const MAX_SUMMARY_QUESTIONS = 5
export const MAX_SUMMARY_QUESTION = 100
export const MAX_SUMMARY_SAID = 220
export const MAX_SUMMARY_SHOWN = 4

/** Cut at a word, with an ellipsis, so a summary never ends mid-word. */
export function shortened(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= limit) return flat
  const cut = flat.slice(0, limit - 1)
  const atWord = cut.lastIndexOf(' ')
  return `${(atWord > limit / 2 ? cut.slice(0, atWord) : cut).replace(/[\s,;:.–—-]+$/, '')}…`
}

/** An ask that holds something worth remembering: what they asked, or what Wiser said or showed. */
function hasContent(entry: ActivityEntry): boolean {
  return entry.kind === 'ask' && Boolean(entry.heard || entry.said || entry.cards?.length)
}

/** The question that started it; a conversation with no words heard is named by what it showed. */
export function conversationTitle(entries: readonly ActivityEntry[]): string {
  const asked = entries.find((entry) => entry.heard)?.heard
  if (asked) return shortened(asked, MAX_CONVERSATION_TITLE)
  const shown = entries.flatMap((entry) => entry.cards ?? []).find((card) => card.title)?.title
  return shown ? shortened(shown, MAX_CONVERSATION_TITLE) : 'Conversation'
}

/** Every conversation in the history, newest first. Dictations and runs of steps are not conversations. */
export function conversationsOf(entries: readonly ActivityEntry[]): Conversation[] {
  return threadsOf(entries).flatMap((thread): Conversation[] => {
    const asks = thread.filter(hasContent)
    if (asks.length === 0) return []
    return [{ id: asks[0]!.thread ?? asks[0]!.id, startedAt: asks[0]!.at, endedAt: asks.at(-1)!.at, title: conversationTitle(asks), entries: asks }]
  })
}

export function conversationSummary(conversation: Conversation): ConversationSummary {
  const asked = conversation.entries.map((entry) => entry.heard).filter((heard): heard is string => Boolean(heard))
  const lastSaid = conversation.entries.findLast((entry) => entry.said)?.said ?? ''
  const shown = [
    ...new Set(
      conversation.entries.flatMap((entry) => entry.cards ?? []).map((card) => (card.title ? `${CARD_KIND_NAMES[card.kind]} “${shortened(card.title, 60)}”` : CARD_KIND_NAMES[card.kind]))
    )
  ]
  return {
    id: conversation.id,
    at: conversation.endedAt,
    title: conversation.title,
    count: conversation.entries.length,
    questions: asked.slice(1).slice(-MAX_SUMMARY_QUESTIONS).map((question) => shortened(question, MAX_SUMMARY_QUESTION)),
    said: shortened(lastSaid, MAX_SUMMARY_SAID),
    shown: shown.slice(-MAX_SUMMARY_SHOWN)
  }
}

/** How much of a card goes into a chat's history: what kind, its title and its first lines. */
const MAX_HISTORY_CARD_LINES = 8

/**
 * A conversation as turns for the model, carried on in the Hub's chat: their words, and Wiser's with a line for each
 * card it showed, so "make that picture 3D" or "explain step 2" has what it refers to.
 */
export function chatHistory(entries: readonly ActivityEntry[]): Array<{ role: 'user' | 'assistant'; text: string }> {
  const turns: Array<{ role: 'user' | 'assistant'; text: string }> = []
  for (const entry of entries) {
    if (entry.kind !== 'ask') continue
    if (entry.heard) turns.push({ role: 'user', text: entry.heard })
    const shown = (entry.cards ?? []).map((card) => {
      const lines = cardPlainText(card).split('\n').slice(1).filter((line) => line.trim()).slice(0, MAX_HISTORY_CARD_LINES)
      return `(Shown: ${CARD_KIND_NAMES[card.kind]} "${card.title}"${lines.length ? `: ${lines.join(' / ')}` : ''})`
    })
    const said = [entry.said ?? entry.failed ?? '', ...shown].filter(Boolean).join('\n')
    if (said) turns.push({ role: 'assistant', text: said })
  }
  return turns
}

/** The card of a past conversation to bring back: the last thing it showed. */
export function lastCardOf(conversation: Conversation): AnswerCard | null {
  for (const entry of [...conversation.entries].reverse()) {
    const card = entry.cards?.at(-1)
    if (card) return card
  }
  return null
}
