import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DAY_MS } from '../shared/activity'
import type { AnswerCard } from '../shared/ipc'
import { ActivityLog } from './activityLog'

let folder = ''
let time = 0
let ids = 0

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'wiser-activity-'))
  time = Date.UTC(2026, 10, 9, 12, 0, 0)
  ids = 0
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const file = (): string => join(folder, 'activity.jsonl')
const open = (options: { maxEntries?: number; maxAgeMs?: number } = {}): ActivityLog => new ActivityLog({ filePath: file(), now: () => time, newId: () => `id-${++ids}`, ...options })
const steps = (title: string, extra: Partial<Extract<AnswerCard, { kind: 'steps' }>> = {}): AnswerCard => ({ kind: 'steps', title, steps: ['Differentiate.', 'Set it to zero.'], answer: '5', ...extra })

describe('an ask', () => {
  it('is one entry: what was heard, what was said, the card and what was done, written when the answer is complete', () => {
    const log = open()
    log.beginAsk('voice')
    log.addAction('Opened Notes')
    log.addCard({ ...steps('Local maximum'), id: 'card-1', isLive: true })
    log.addCard({ ...steps('Local maximum'), id: 'card-1' })
    expect(log.list()).toEqual([])
    time += 4_000
    log.finishAsk({ heard: 'Isko solve karke batao', said: 'The maximum is 5.' })
    const [entry] = log.list()
    expect(log.list()).toHaveLength(1)
    expect(entry).toMatchObject({ id: 'id-1', kind: 'ask', via: 'voice', heard: 'Isko solve karke batao', said: 'The maximum is 5.', did: ['Opened Notes'] })
    // The card is there once (the live version was replaced), without what only mattered while it was drawn.
    expect(entry!.cards).toEqual([steps('Local maximum')])
    expect(entry!.at).toBe(Date.UTC(2026, 10, 9, 12, 0, 0))
  })

  it('does not repeat the words as a card: a typed answer is also shown as a plain reply', () => {
    const log = open()
    log.beginAsk('typed')
    log.addCard({ kind: 'reply', title: 'What is a stack', text: 'A pile you add to and take from the top.' })
    log.finishAsk({ heard: 'What is a stack', said: 'A pile you add to and take from the top.' })
    expect(log.list()[0]!.cards).toBeUndefined()
    expect(log.list()[0]!.said).toBe('A pile you add to and take from the top.')
  })

  it('takes a card that lands just after the answer, and not one that comes much later', () => {
    const log = open()
    log.beginAsk('voice')
    log.finishAsk({ heard: 'Draw how this works', said: 'Here you go.' })
    time += 5_000
    log.addCard({ kind: 'diagram', title: 'Flow', steps: ['One', 'Two'], svg: '<svg></svg>' })
    expect(log.list()[0]!.cards).toHaveLength(1)
    time += 20_000
    log.addCard(steps('Another'))
    expect(log.list()[0]!.cards).toHaveLength(1)
  })

  it('keeps a failed question with why, but not an empty failure', () => {
    const log = open()
    log.beginAsk('typed')
    log.finishAsk({ heard: 'Explain this', failed: "This hour's free limit is reached" })
    expect(log.list()[0]).toMatchObject({ heard: 'Explain this', failed: "This hour's free limit is reached" })
    log.beginAsk('voice')
    log.finishAsk({ failed: 'Hold the keys while you ask' })
    expect(log.list()).toHaveLength(1)
  })

  it('keeps what it had when they ask again before the first answer ended', () => {
    const log = open()
    log.beginAsk('voice')
    log.addCard(steps('First'))
    time += 1_000
    log.beginAsk('voice')
    log.finishAsk({ heard: 'second', said: 'ok' })
    expect(log.list().map((entry) => entry.heard ?? entry.cards?.[0]?.title)).toEqual(['second', 'First'])
  })
})

describe('dictation and actions', () => {
  it('keeps the words dictated, tidied, and nothing for silence', () => {
    const log = open()
    log.addDictation('  First, design is done.\n Second, server is deployed. ')
    log.addDictation('   ')
    expect(log.list()).toHaveLength(1)
    expect(log.list()[0]).toMatchObject({ kind: 'dictation', heard: 'First, design is done. Second, server is deployed.' })
  })

  it('gathers steps done one after another into one entry, and starts another after a pause', () => {
    const log = open()
    log.addAction('Opened Sheets')
    time += 20_000
    log.addAction('Clicked Share')
    expect(log.list()).toHaveLength(1)
    expect(log.list()[0]!.did).toEqual(['Opened Sheets', 'Clicked Share'])
    time += 200_000
    log.addAction('Opened Notes')
    expect(log.list()).toHaveLength(2)
  })
})

describe('what is kept', () => {
  it('masks secrets in the words and in a card', () => {
    const log = open()
    log.beginAsk('typed')
    log.addCard({ kind: 'draft', title: 'Header', text: 'Send Authorization: Bearer aB3dE6gH9jK2mN5pQ8sT1vW4yZ7xx with it.' })
    log.finishAsk({ heard: 'My header is Bearer aB3dE6gH9jK2mN5pQ8sT1vW4yZ7xx', said: 'Keep that private.' })
    const saved = readFileSync(file(), 'utf8')
    expect(saved).not.toContain('aB3dE6gH9jK2mN5pQ8sT1vW4yZ7xx')
    expect(saved).toContain('REDACTED')
  })

  it('is kept in a file only you can read, and comes back after a restart', () => {
    const log = open()
    log.addDictation('Remember the milk')
    // Windows has no Unix file modes (every file reads as 666); the folder under the user's profile is what keeps it private there.
    if (process.platform !== 'win32') expect(statSync(file()).mode & 0o777).toBe(0o600)
    const again = open()
    expect(again.list().map((entry) => entry.heard)).toEqual(['Remember the milk'])
  })

  it('loses only a damaged line, not the rest', () => {
    const log = open()
    log.addDictation('one')
    time += 1_000
    log.addDictation('two')
    writeFileSync(file(), `${readFileSync(file(), 'utf8')}{"id": "broken"\nnot json\n`)
    expect(open().list().map((entry) => entry.heard)).toEqual(['two', 'one'])
  })

  it('keeps the newest entries up to a limit, and drops old ones', () => {
    const log = open({ maxEntries: 3, maxAgeMs: 10 * DAY_MS })
    for (const word of ['a', 'b', 'c', 'd']) {
      log.addDictation(word)
      time += 1_000
    }
    expect(log.list().map((entry) => entry.heard)).toEqual(['d', 'c', 'b'])
    time += 11 * DAY_MS
    expect(open({ maxEntries: 3, maxAgeMs: 10 * DAY_MS }).list()).toEqual([])
  })
})

describe('removing, and the switch', () => {
  it('removes one entry, or all of them, and the file goes with them', () => {
    const log = open()
    log.addDictation('one')
    time += 1_000
    log.addDictation('two')
    log.remove('id-1')
    expect(log.list().map((entry) => entry.heard)).toEqual(['two'])
    expect(open().list().map((entry) => entry.heard)).toEqual(['two'])
    log.clear()
    expect(log.list()).toEqual([])
    expect(existsSync(file())).toBe(false)
  })

  it('records nothing while it is off, and stays off after a restart', () => {
    const log = open()
    log.setKeeping(false)
    log.beginAsk('voice')
    log.addCard(steps('X'))
    log.finishAsk({ heard: 'hello', said: 'hi' })
    log.addDictation('words')
    log.addAction('Opened Notes')
    expect(log.list()).toEqual([])
    expect(open().isKeeping()).toBe(false)
    log.setKeeping(true)
    expect(open().isKeeping()).toBe(true)
  })

  it('tells listeners when the list changes', () => {
    const log = open()
    let calls = 0
    const stop = log.onChange(() => (calls += 1))
    log.addDictation('one')
    log.remove('id-1')
    stop()
    log.addDictation('two')
    expect(calls).toBe(2)
  })

  it('writes a late change to disk when flushed', () => {
    const log = open()
    log.beginAsk('voice')
    log.finishAsk({ heard: 'draw it', said: 'ok' })
    log.addCard({ kind: 'diagram', title: 'Flow', steps: ['One'], svg: '<svg></svg>' })
    log.flush()
    expect(open().list()[0]!.cards).toHaveLength(1)
  })
})

describe('dictation audio recording', () => {
  it('writes no audio folder and no audio fields when a dictation comes without a clip', () => {
    const log = open()
    log.addDictation('Ship the feature')

    const [entry] = log.list()
    expect(entry?.heard).toBe('Ship the feature')
    expect(entry?.audioFile).toBeUndefined()
    expect(entry?.audioMs).toBeUndefined()
    expect(existsSync(join(folder, 'history_audio'))).toBe(false)
  })

  it('saves the voice clip to disk and serves it via entryAudioDataUrl', () => {
    const log = open()
    const bytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])
    log.addDictation('Ship the feature', { bytes, mediaType: 'audio/webm', durationMs: 4_250 })

    const [entry] = log.list()
    expect(entry).toBeDefined()
    expect(entry?.heard).toBe('Ship the feature')
    expect(entry?.audioMs).toBe(4_250)
    expect(entry?.audioFile).toMatch(/^id-1\.voice\.webm$/)

    const audioPath = join(folder, 'history_audio', entry!.audioFile!)
    expect(existsSync(audioPath)).toBe(true)
    expect(readFileSync(audioPath)).toEqual(Buffer.from(bytes))

    const dataUrl = log.entryAudioDataUrl(entry!.id)
    expect(dataUrl).toBe(`data:audio/webm;base64,${Buffer.from(bytes).toString('base64')}`)
  })

  it('removes the audio file when the entry is removed or cleared', () => {
    const log = open()
    const bytes = new Uint8Array([1, 2, 3, 4])
    log.addDictation('First dictation', { bytes, mediaType: 'audio/webm', durationMs: 2_000 })
    log.addDictation('Second dictation', { bytes, mediaType: 'audio/webm', durationMs: 3_000 })

    const entries = log.list()
    const file1 = join(folder, 'history_audio', entries.find((e) => e.heard === 'First dictation')!.audioFile!)
    const file2 = join(folder, 'history_audio', entries.find((e) => e.heard === 'Second dictation')!.audioFile!)

    expect(existsSync(file1)).toBe(true)
    expect(existsSync(file2)).toBe(true)

    log.remove(entries.find((e) => e.heard === 'First dictation')!.id)
    expect(existsSync(file1)).toBe(false)
    expect(existsSync(file2)).toBe(true)

    log.clear()
    expect(existsSync(file2)).toBe(false)
  })

  it('deletes audio files when older entries are pruned', () => {
    const log = open({ maxEntries: 2 })
    const bytes = new Uint8Array([9, 8, 7])
    log.addDictation('entry-1', { bytes, mediaType: 'audio/webm', durationMs: 1_000 })
    time += 1_000
    log.addDictation('entry-2', { bytes, mediaType: 'audio/webm', durationMs: 1_000 })
    time += 1_000

    const file1 = join(folder, 'history_audio', 'id-1.voice.webm')
    expect(existsSync(file1)).toBe(true)

    log.addDictation('entry-3', { bytes, mediaType: 'audio/webm', durationMs: 1_000 })
    expect(existsSync(file1)).toBe(false)
    expect(log.list().map((e) => e.heard)).toEqual(['entry-3', 'entry-2'])
  })
})

describe('a conversation', () => {
  it('keeps the questions the server answered as one conversation together, and starts a new one when it did not', () => {
    const log = open()
    log.beginAsk('voice')
    log.finishAsk({ heard: 'Visualize this problem', said: 'Here it is.' })
    time += 180_000
    log.beginAsk('voice')
    log.finishAsk({ heard: 'Explain step 2 of that', said: 'Step 2 looks up the target.', continues: true })
    time += 60_000
    log.beginAsk('voice')
    log.finishAsk({ heard: 'And step 3?', said: 'It returns the pair.', continues: true })
    time += 60_000
    log.beginAsk('voice')
    log.finishAsk({ heard: "What's the weather", said: 'Sunny.' })
    const byId = Object.fromEntries(log.list().map((entry) => [entry.heard, entry.thread]))
    expect(byId).toEqual({ 'Visualize this problem': undefined, 'Explain step 2 of that': 'id-1', 'And step 3?': 'id-1', "What's the weather": undefined })
  })

  it('keeps its conversation after the app opens again', () => {
    const log = open()
    log.beginAsk('voice')
    log.finishAsk({ heard: 'First', said: 'One.' })
    log.flush()
    const reopened = open()
    time += 1_000
    reopened.beginAsk('voice')
    reopened.finishAsk({ heard: 'Second', said: 'Two.', continues: true })
    expect(reopened.list().find((entry) => entry.heard === 'Second')?.thread).toBe('id-1')
  })
})

describe('a chat in the Hub', () => {
  it('joins the conversation it was asked in, says which entry it wrote, and takes a picture that finished later', () => {
    const log = open()
    log.beginAsk('voice')
    log.finishAsk({ heard: 'Visualize this problem', said: 'Here it is.' })
    time += 3 * DAY_MS
    log.beginAsk('typed', { thread: 'id-1' })
    const id = log.finishAsk({ heard: 'And step 3?', said: 'It returns the pair.' })
    expect(id).toBe('id-2')
    expect(log.get('id-2')?.thread).toBe('id-1')
    log.addCardTo('id-2', steps('Step 3'))
    expect(log.get('id-2')?.cards).toEqual([steps('Step 3')])
  })
})

describe('conversations put right by hand', () => {
  const ask = (log: ActivityLog, heard: string, continues: boolean): string => {
    time += 60_000
    log.beginAsk('voice')
    return log.finishAsk({ heard, said: 'An answer.', continues })!
  }

  it('splits a question that was another subject, with the ones after it, into a conversation of its own', () => {
    const log = open()
    const table = ask(log, 'How do I insert a table?', false)
    ask(log, 'Make it 3 by 3', true)
    const bernoulli = ask(log, "What is Bernoulli's equation?", true)
    const after = ask(log, 'Where is it used?', true)
    expect(log.splitFrom(bernoulli)).toBe(true)
    const threadOf = (id: string) => log.get(id)?.thread ?? id
    expect(threadOf(bernoulli)).toBe(bernoulli)
    expect(threadOf(after)).toBe(bernoulli)
    expect(threadOf(table)).toBe(table)
    // Kept that way when the history is read back.
    expect(open().get(after)?.thread).toBe(bernoulli)
    expect(log.splitFrom(table)).toBe(false)
  })

  it('joins a conversation taken as another subject back onto the one before it', () => {
    const log = open()
    const first = ask(log, 'Explain this graph', false)
    log.addDictation('a dictation in between')
    const second = ask(log, 'And the red line?', false)
    const third = ask(log, 'Why does it dip?', true)
    expect(log.joinWithPrevious(third)).toBe(true)
    expect(log.get(second)?.thread).toBe(first)
    expect(log.get(third)?.thread).toBe(first)
    expect(log.joinWithPrevious(first)).toBe(false)
  })

  it('keeps everything unless told to keep less', () => {
    const log = open()
    ask(log, 'Long ago', false)
    time += 400 * DAY_MS
    ask(log, 'Today', false)
    expect(log.list()).toHaveLength(2)
    log.setMaxAge(365 * DAY_MS)
    expect(log.list().map((entry) => entry.heard)).toEqual(['Today'])
  })
})
