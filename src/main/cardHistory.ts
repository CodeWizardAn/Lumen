import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { AnswerCard } from '../shared/ipc'

/**
 * The card shelf: every card Wiser showed, so a solution, table or draft isn't
 * lost when its card fades. Kept in userData on this Mac (the last
 * MAX_KEPT_CARDS); the tray lists today's and brings any back to the cursor.
 */

const MAX_KEPT_CARDS = 60

export interface KeptCard {
  /** Unix ms. */
  at: number
  card: AnswerCard
  /** The card's own id, if it had one: a later version replaces this copy. */
  cardId?: string
}

export class CardHistory {
  private keptCards: KeptCard[] = this.read()

  /** Live dictation drafts change as you speak; only finished cards are kept. */
  keep(card: AnswerCard): void {
    if (card.isLive) return
    // Shown again from the shelf, it's a new card: no id that would merge it into one on screen.
    const keptCard: KeptCard = { at: Date.now(), card: { ...card, id: undefined, isLive: undefined }, cardId: card.id }
    // The same card shown again (an update in place) replaces its earlier copy.
    this.keptCards = [...this.keptCards.filter((kept) => !card.id || kept.cardId !== card.id), keptCard].slice(-MAX_KEPT_CARDS)
    this.write()
  }

  /** Today's cards, newest first. */
  today(): KeptCard[] {
    const startOfToday = new Date().setHours(0, 0, 0, 0)
    return this.keptCards.filter((kept) => kept.at >= startOfToday).reverse()
  }

  clear(): void {
    this.keptCards = []
    this.write()
  }

  private path(): string {
    return join(app.getPath('userData'), 'cards.json')
  }

  private read(): KeptCard[] {
    try {
      const stored = JSON.parse(readFileSync(this.path(), 'utf8')) as unknown
      return Array.isArray(stored) ? stored.filter((kept): kept is KeptCard => typeof kept?.at === 'number' && typeof kept?.card?.kind === 'string') : []
    } catch {
      return []
    }
  }

  private write(): void {
    try {
      writeFileSync(this.path(), JSON.stringify(this.keptCards))
    } catch {
      // A full disk shouldn't break answering; the shelf just misses this one.
    }
  }
}
