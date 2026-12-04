import { describe, expect, it } from 'vitest'
import { CONVERSATION_GAP_MS, MAX_CONVERSATION_AGE_MS, conversationAfterScreenExpires, liveTurns, type ConversationTurn } from './conversationMemory'

const NOW = 1_700_000_000_000

function turn(secondsAgo: number, text: string, role: ConversationTurn['role'] = 'user'): ConversationTurn {
  return { role, text, atMs: NOW - secondsAgo * 1000 }
}

describe('liveTurns', () => {
  it('keeps the turns of a conversation still being had', () => {
    const stored = [turn(40, 'what is a three-way handshake'), turn(38, 'SYN, SYN-ACK, ACK.', 'assistant'), turn(8, 'and the next step?')]
    expect(liveTurns(stored, NOW).map((each) => each.text)).toEqual([
      'what is a three-way handshake',
      'SYN, SYN-ACK, ACK.',
      'and the next step?'
    ])
  })

  it('drops everything after a silence, so a later question starts fresh', () => {
    const stored = [turn(2_400, 'what is a three-way handshake'), turn(2_398, 'SYN, SYN-ACK, ACK.', 'assistant')]
    expect(liveTurns(stored, NOW)).toEqual([])
  })

  it('counts the silence from the last thing said, not from the first', () => {
    const quietFor = CONVERSATION_GAP_MS / 1000 + 10
    const stored = [turn(quietFor + 5, 'earlier'), turn(quietFor, 'also earlier', 'assistant')]
    expect(liveTurns(stored, NOW)).toEqual([])
  })

  it('cuts a live thread at a gap inside it', () => {
    const stored = [turn(1_200, 'a question from before lunch'), turn(1_198, 'an answer from before lunch', 'assistant'), turn(5, 'a new question')]
    expect(liveTurns(stored, NOW).map((each) => each.text)).toEqual(['a new question'])
  })

  it('forgets turns past the age limit even when questions never stopped', () => {
    const tooOld = MAX_CONVERSATION_AGE_MS / 1000 + 60
    const stored = [
      turn(tooOld, 'the first subject'),
      turn(tooOld - 60, 'still the first subject', 'assistant'),
      turn(120, 'much later'),
      turn(5, 'and now')
    ]
    expect(liveTurns(stored, NOW).map((each) => each.text)).toEqual(['much later', 'and now'])
  })

  it('treats a turn stored without a time as too old to use', () => {
    expect(liveTurns([{ role: 'user', text: 'from an older server' }], NOW)).toEqual([])
  })

  it('has nothing to say about an empty conversation', () => {
    expect(liveTurns([], NOW)).toEqual([])
  })
})

describe("when their screen's two minutes are up", () => {
  const now = 1_800_000_000_000
  const said = (secondsAgo: number, role: ConversationTurn['role'] = 'user'): ConversationTurn => ({ role, text: 'x', atMs: now - secondsAgo * 1000 })

  it('keeps a conversation paused for two minutes, and the picture it showed, and comes back when it will have lapsed', () => {
    const result = conversationAfterScreenExpires([said(150), said(140, 'assistant')], { shownAtMs: now - 140_000 }, now)
    expect(result).toEqual({ keepTurns: true, keepCard: true, checkAgainAtMs: now - 140_000 + CONVERSATION_GAP_MS + 1_000 })
  })

  it('lets everything go once the conversation has gone quiet long enough', () => {
    const quiet = CONVERSATION_GAP_MS / 1000 + 5
    expect(conversationAfterScreenExpires([said(quiet + 10), said(quiet, 'assistant')], { shownAtMs: now - quiet * 1000 }, now)).toEqual({
      keepTurns: false,
      keepCard: false,
      checkAgainAtMs: null
    })
  })
})
