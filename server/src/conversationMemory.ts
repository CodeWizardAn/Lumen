/**
 * How long Wiser remembers what was just said, and when it stops.
 *
 * Direct mode keeps the last few turns so "and the next one?" or "say that again" work. The danger is the
 * other end of that: a question asked forty minutes later, after the app was quit and reopened, arriving
 * with yesterday's answer still sitting in front of it. That happened — someone asked about a three-way
 * handshake, came back much later, asked something Whisper garbled, and was told about the handshake again.
 * The turns had no time on them, so nothing could tell a follow-up from a fresh start.
 *
 * Two rules, both about time rather than count:
 *
 *  - A thread ends at a silence. If nothing has been said for `CONVERSATION_GAP_MS`, the next question is a
 *    new conversation and the old turns are dropped whole. People do not come back to a sentence after four
 *    minutes of quiet; they start again.
 *  - Nothing is remembered past `MAX_CONVERSATION_AGE_MS`, however unbroken the chain of questions. A long
 *    working session is still a dozen different subjects.
 *
 * A turn stored before this existed has no `atMs`, and is treated as too old to use: on the day this ships,
 * every live zombie conversation is dropped at its next question, which is the point.
 */

export interface ConversationTurn {
  role: 'user' | 'assistant'
  text: string
  /** When it was said. Absent on turns stored by an older version of the server. */
  atMs?: number
}

/**
 * Quiet for this long and the next question starts a new conversation. Wiser now ends an answer with a follow-up
 * offer, and someone reading a visual or trying the step it suggested takes minutes before they press again: at 4
 * minutes the LeetCode visual was forgotten by the time they asked about it (26 Nov).
 */
export const CONVERSATION_GAP_MS = 10 * 60 * 1000
/** The oldest a turn can be and still be put in front of the model, however busy the session. */
export const MAX_CONVERSATION_AGE_MS = 60 * 60 * 1000

/**
 * When their screen's time is up (two minutes after the last press): what of the conversation stays, and when to
 * look again. The turns and the card last shown stay while the conversation is open; `checkAgainAtMs` is when it will
 * have lapsed, or null when nothing is left to keep.
 */
export function conversationAfterScreenExpires(
  stored: readonly ConversationTurn[],
  lastCard: { shownAtMs: number } | undefined,
  nowMs: number
): { keepTurns: boolean; keepCard: boolean; checkAgainAtMs: number | null } {
  const turns = liveTurns(stored, nowMs)
  const keepCard = lastCard !== undefined && nowMs - lastCard.shownAtMs < CONVERSATION_GAP_MS
  const lastSaidAtMs = Math.max(turns.at(-1)?.atMs ?? 0, keepCard ? lastCard.shownAtMs : 0)
  return { keepTurns: turns.length > 0, keepCard, checkAgainAtMs: lastSaidAtMs > 0 ? lastSaidAtMs + CONVERSATION_GAP_MS + 1_000 : null }
}

/**
 * The stored turns that are still part of what is being said now, oldest first. Empty when the thread has
 * lapsed, which is the answer to "do not bring the last subject into this question".
 */
export function liveTurns(stored: readonly ConversationTurn[], nowMs: number): ConversationTurn[] {
  if (stored.length === 0) return []
  const last = stored[stored.length - 1]!
  // A thread is only live if its most recent turn is: one silence ends the whole thing, not just its tail.
  if (last.atMs === undefined || nowMs - last.atMs >= CONVERSATION_GAP_MS) return []
  // Within a live thread, keep the run of turns at the end that are each young enough and close enough to
  // the one after them. A gap in the middle ended an earlier conversation just as firmly as a gap now.
  const live: ConversationTurn[] = []
  let nextAtMs = nowMs
  for (let index = stored.length - 1; index >= 0; index -= 1) {
    const turn = stored[index]!
    if (turn.atMs === undefined) break
    if (nowMs - turn.atMs >= MAX_CONVERSATION_AGE_MS) break
    if (nextAtMs - turn.atMs >= CONVERSATION_GAP_MS) break
    live.unshift(turn)
    nextAtMs = turn.atMs
  }
  return live
}
