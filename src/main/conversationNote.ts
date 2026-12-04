import { cardPlainText, CARD_KIND_NAMES } from '../shared/activity'
import type { Conversation } from '../shared/conversations'
import type { AnswerCard } from '../shared/ipc'
import { localDayKey } from '../shared/scraps'
import { datedNoteFileName, noteLink, yaml } from './scrapNote'

/**
 * Wiser's memory as linked notes, beside the scrap notes in the vault folder (scrapVault.ts): each conversation is a note
 * with every question, what Wiser said, what it showed and did, and links to what was saved during it; each day is a note
 * linking that day's conversations and saves. In Obsidian the links make a graph, and a scrap's note lists the
 * conversation it came from among its backlinks.
 */

/** How many lines of a card go into the note: a whole solution, not a whole document. */
const MAX_CARD_LINES = 40
/** A scrap saved this soon after a conversation's last question was still part of it. */
export const SAVED_DURING_GRACE_MS = 60_000

export function conversationNoteFileName(conversation: Pick<Conversation, 'id' | 'startedAt' | 'title'>): string {
  return datedNoteFileName(conversation.startedAt, conversation.title, conversation.id, 'Conversation')
}

/** "2026-11-29 Wiser.md": named so it never takes the place of their own daily note of the same date. */
export function dayNoteFileName(dayKey: string): string {
  return `${dayKey} Wiser.md`
}

function clock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

/** A card as a callout: its kind and title, then what it held, line by line. */
function cardCallout(card: AnswerCard): string[] {
  const title = card.title.replace(/\s+/g, ' ').trim()
  const body = cardPlainText(card).split('\n').slice(1).filter((line) => line.trim()).slice(0, MAX_CARD_LINES)
  return [`> [!example] ${CARD_KIND_NAMES[card.kind]}${title ? `: ${title}` : ''}`, ...body.map((line) => `> ${line}`), '']
}

export function conversationNote(conversation: Conversation, savedDuring: readonly string[]): string {
  const asks = conversation.entries.length
  const lines = [
    '---',
    `title: ${yaml(conversation.title)}`,
    'type: conversation',
    `started: ${new Date(conversation.startedAt).toISOString()}`,
    `ended: ${new Date(conversation.endedAt).toISOString()}`,
    `questions: ${asks}`,
    'tags: [wiser, conversation]',
    `wiser_id: ${yaml(conversation.id)}`,
    '---',
    '',
    `# ${conversation.title}`,
    '',
    `${noteLink(dayNoteFileName(localDayKey(conversation.startedAt)))} · ${asks} ${asks === 1 ? 'question' : 'questions'} · ${clock(conversation.startedAt)}${conversation.endedAt - conversation.startedAt >= 60_000 ? ` – ${clock(conversation.endedAt)}` : ''}`,
    ''
  ]
  for (const entry of conversation.entries) {
    lines.push(`### ${clock(entry.at)}`, '')
    if (entry.heard) lines.push(`**You:** ${entry.heard}`, '')
    if (entry.said) lines.push(`**Wiser:** ${entry.said}`, '')
    if (entry.failed) lines.push(`*${entry.failed}.*`, '')
    for (const card of entry.cards ?? []) lines.push(...cardCallout(card))
    if (entry.did?.length) lines.push('Done on screen:', ...entry.did.map((step) => `- ${step}`), '')
  }
  if (savedDuring.length) lines.push('## Saved during this conversation', '', ...savedDuring.map((name) => `- ${noteLink(name)}`), '')
  return lines.join('\n')
}

export interface DayContents {
  dayKey: string
  conversations: Array<{ fileName: string; questions: number }>
  saves: Array<{ fileName: string }>
}

export function dayNote(day: DayContents): string {
  const [year, month, date] = day.dayKey.split('-').map(Number)
  const heading = new Date(year!, month! - 1, date!).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const lines = ['---', `date: ${day.dayKey}`, 'type: day', 'tags: [wiser, day]', '---', '', `# ${heading}`, '']
  if (day.conversations.length) {
    lines.push('## Conversations', '', ...day.conversations.map((item) => `- ${noteLink(item.fileName)} · ${item.questions} ${item.questions === 1 ? 'question' : 'questions'}`), '')
  }
  if (day.saves.length) lines.push('## Saved', '', ...day.saves.map((item) => `- ${noteLink(item.fileName)}`), '')
  return lines.join('\n')
}
