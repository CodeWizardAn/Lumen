import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { ActivityEntry } from '../shared/activity'
import type { AnswerCard } from '../shared/ipc'
import { maskSecrets } from './secretScan'

/**
 * What Wiser keeps of what you did with it, for the history window: the questions you asked and what it
 * answered, the words you dictated, what it did on your screen. A file on this Mac (userData/activity.jsonl,
 * one entry a line, readable only by you), never sent anywhere. Never a screenshot; audio only of a dictation, and
 * only when they switched "Keep a recording of each dictation" on (the caller decides: see index.ts). Words and card
 * text are stored with secrets masked (secretScan.ts), what Wiser typed or clicked only as a short description,
 * kept for as long as they chose in Settings (forever unless they said otherwise: it is only text). Turned off,
 * nothing is recorded.
 *
 * An ask is recorded as one entry: it opens when the question is sent, the cards and actions that arrive while
 * it is answered join it, and it is written when the answer is complete.
 */

/** Forever, unless they choose a shorter time in Settings (setMaxAge). */
const KEEP_FOREVER = Number.POSITIVE_INFINITY
/** A card or action that arrives this soon after an answer ended still belongs to it. */
const LATE_MS = 15_000
/** Steps one after another (a plan) are one entry when each follows the last by less than this. */
const ACTION_RUN_MS = 90_000
const MAX_TEXT_CHARACTERS = 6_000
const MAX_ACTIONS_PER_ENTRY = 30
const REWRITE_DELAY_MS = 500

const AUDIO_EXTENSIONS: Record<string, string> = {
  webm: 'audio/webm',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  wav: 'audio/wav'
}

interface OpenAsk {
  id: string
  /** The conversation it carries on, when the caller says which (a chat in the Hub). */
  thread?: string
  at: number
  via: 'voice' | 'typed'
  /** Newest version of each card (a card still being drawn is shown again with the same id as it grows). */
  cards: Array<{ cardId?: string; card: AnswerCard }>
  did: string[]
}

export interface ActivityLogOptions {
  filePath: string
  audioDir?: string
  now?: () => number
  newId?: () => string
  maxEntries?: number
  maxAgeMs?: number
}

export class ActivityLog {
  private entries: ActivityEntry[]
  private open: OpenAsk | null = null
  private lastClosed: { id: string; at: number } | null = null
  /** The entry a run of Wiser's steps is being gathered into, and when it last gained one. */
  private actionRun: { id: string; touchedAt: number } | null = null
  private listeners = new Set<() => void>()
  private rewriteTimer: ReturnType<typeof setTimeout> | null = null
  private isDirty = false
  private readonly audioDir: string
  private readonly now: () => number
  private readonly newId: () => string
  private readonly maxEntries: number
  private maxAgeMs: number

  constructor(private readonly options: ActivityLogOptions) {
    this.audioDir = options.audioDir ?? join(dirname(options.filePath), 'history_audio')
    this.now = options.now ?? Date.now
    this.newId = options.newId ?? randomUUID
    this.maxEntries = options.maxEntries ?? KEEP_FOREVER
    this.maxAgeMs = options.maxAgeMs ?? KEEP_FOREVER
    this.entries = this.read()
    if (this.prune()) this.rewrite()
  }

  // ---------- reading ----------

  /** Newest first. */
  list(): ActivityEntry[] {
    return [...this.entries].sort((a, b) => b.at - a.at)
  }

  get(id: string): ActivityEntry | undefined {
    return this.entries.find((entry) => entry.id === id)
  }

  /** Told when entries are added, changed or removed (the history window refreshes). */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  // ---------- the setting ----------

  isKeeping(): boolean {
    return !existsSync(this.offFlagPath())
  }

  setKeeping(keep: boolean): void {
    try {
      if (keep) {
        if (existsSync(this.offFlagPath())) unlinkSync(this.offFlagPath())
      } else {
        this.ensureFolder()
        writeFileSync(this.offFlagPath(), '')
        this.open = null
      }
    } catch {
      // A full disk shouldn't break answering; the setting just doesn't stick.
    }
  }

  // ---------- recording ----------

  /** A question was sent: what arrives until its answer is complete belongs to it. `thread`: the conversation it carries on. */
  beginAsk(via: 'voice' | 'typed', options: { thread?: string } = {}): void {
    if (!this.isKeeping()) {
      this.open = null
      return
    }
    // One still open means its answer never ended (they asked again): keep what it had.
    if (this.open) this.finishAsk({})
    this.open = { id: this.newId(), at: this.now(), via, cards: [], did: [], ...(options.thread ? { thread: options.thread } : {}) }
  }

  addCard(card: AnswerCard): void {
    const cleaned = this.cleanCard(card)
    if (this.open) {
      const existing = card.id ? this.open.cards.findIndex((kept) => kept.cardId === card.id) : -1
      if (existing >= 0) this.open.cards[existing] = { cardId: card.id, card: cleaned }
      else this.open.cards.push({ cardId: card.id, card: cleaned })
      return
    }
    const late = this.lateEntry()
    if (!late) return
    const cards = late.cards ?? []
    const same = cards.findIndex((kept) => kept.kind === cleaned.kind && kept.title === cleaned.title)
    if (same >= 0) cards[same] = cleaned
    else cards.push(cleaned)
    late.cards = cards
    this.markDirty()
    this.notify()
  }

  /** A card that belongs to an entry already written (a picture finished after its answer, in the Hub's chat). */
  addCardTo(id: string, card: AnswerCard): void {
    const entry = this.get(id)
    if (!entry) return
    const cleaned = this.cleanCard(card)
    const cards = entry.cards ?? []
    const same = cards.findIndex((kept) => kept.kind === cleaned.kind && kept.title === cleaned.title)
    if (same >= 0) cards[same] = cleaned
    else cards.push(cleaned)
    entry.cards = cards
    this.markDirty()
    this.notify()
  }

  /** A short description of something Wiser did on the screen ("Opened Notes"), never what it typed. */
  addAction(label: string): void {
    if (!this.isKeeping()) return
    const text = this.clean(label, 140)
    if (!text) return
    if (this.open) {
      if (this.open.did.length < MAX_ACTIONS_PER_ENTRY) this.open.did.push(text)
      return
    }
    const late = this.lateEntry()
    const run = this.actionRun && this.now() - this.actionRun.touchedAt < ACTION_RUN_MS ? this.get(this.actionRun.id) : undefined
    const target = late ?? run
    if (target) {
      const did = target.did ?? []
      if (did.length < MAX_ACTIONS_PER_ENTRY) did.push(text)
      target.did = did
      if (target === run && this.actionRun) this.actionRun.touchedAt = this.now()
      this.markDirty()
      this.notify()
      return
    }
    const entry: ActivityEntry = { id: this.newId(), at: this.now(), kind: 'action', did: [text] }
    this.actionRun = { id: entry.id, touchedAt: this.now() }
    this.commit(entry)
  }

  /**
   * The answer is complete. `heard`: what they said (or typed), `said`: what Wiser said, `failed`: why it could not answer,
   * `continues`: the server answered it as part of the conversation before it, so it joins that conversation's item.
   */
  finishAsk(result: { heard?: string; said?: string; failed?: string; continues?: boolean }): string | null {
    const open = this.open
    this.open = null
    if (!open) return null
    const heard = this.clean(result.heard, MAX_TEXT_CHARACTERS)
    const said = this.clean(result.said, MAX_TEXT_CHARACTERS)
    // A typed question's words also go on a plain "reply" card: the entry already says them.
    const cards = open.cards.map((kept) => kept.card).filter((card) => !(card.kind === 'reply' && said && sameWords(card.text, said)))
    if (!heard && cards.length === 0 && open.did.length === 0) return null
    const failed = result.failed && !said && cards.length === 0 ? this.clean(result.failed, 160) : ''
    const earlier = !open.thread && result.continues ? this.newestAsk() : undefined
    const thread = open.thread ?? (earlier ? (earlier.thread ?? earlier.id) : undefined)
    const entry: ActivityEntry = {
      id: open.id,
      at: open.at,
      kind: 'ask',
      via: open.via,
      ...(heard ? { heard } : {}),
      ...(said ? { said } : {}),
      ...(cards.length ? { cards } : {}),
      ...(open.did.length ? { did: open.did } : {}),
      ...(failed ? { failed } : {}),
      ...(thread ? { thread } : {})
    }
    this.commit(entry)
    this.lastClosed = { id: entry.id, at: this.now() }
    return entry.id
  }

  /** Words they dictated (typed where their cursor was). */
  addDictation(text: string, audio?: { bytes: Uint8Array; mediaType: string; durationMs: number }): void {
    if (!this.isKeeping()) return
    const heard = this.clean(text, MAX_TEXT_CHARACTERS)
    if (!heard) return
    const id = this.newId()
    let audioFile: string | undefined
    let audioMs: number | undefined
    if (audio && audio.bytes && audio.bytes.byteLength > 0) {
      audioFile = this.writeAudio(id, audio.bytes, audio.mediaType)
      if (audioFile && typeof audio.durationMs === 'number' && Number.isFinite(audio.durationMs) && audio.durationMs > 0) {
        audioMs = Math.round(audio.durationMs)
      }
    }
    this.commit({
      id,
      at: this.now(),
      kind: 'dictation',
      heard,
      ...(audioFile ? { audioFile } : {}),
      ...(audioMs !== undefined ? { audioMs } : {})
    })
  }

  /** The recording as a data URL, loaded only when it's about to be played. */
  entryAudioDataUrl(id: string): string | null {
    const entry = this.get(id)
    const fileName = entry?.audioFile
    if (!fileName || basename(fileName) !== fileName) return null
    const ext = fileName.split('.').pop() ?? ''
    const mime = AUDIO_EXTENSIONS[ext] ?? 'audio/webm'
    try {
      return `data:${mime};base64,${readFileSync(join(this.audioDir, fileName)).toString('base64')}`
    } catch {
      return null
    }
  }

  /** How long to keep what is recorded (null: forever); anything older goes now. */
  setMaxAge(maxAgeMs: number | null): void {
    this.maxAgeMs = maxAgeMs ?? KEEP_FOREVER
    if (this.prune()) {
      this.rewrite()
      this.notify()
    }
  }

  // ---------- conversations ----------

  /**
   * This question, and the ones after it in its conversation, become a conversation of their own: it was another
   * subject, though Wiser took it as the same one. False when it already starts its conversation.
   */
  splitFrom(id: string): boolean {
    const entry = this.get(id)
    if (!entry || entry.kind !== 'ask' || !entry.thread) return false
    const from = entry.thread
    for (const other of this.entries) if (other !== entry && other.thread === from && other.at >= entry.at) other.thread = entry.id
    delete entry.thread
    this.rewrite()
    this.notify()
    return true
  }

  /**
   * The conversation this question is in joins the one before it: the same subject, though Wiser took it as another.
   * False when there is no conversation before it.
   */
  joinWithPrevious(id: string): boolean {
    const entry = this.get(id)
    if (!entry || entry.kind !== 'ask') return false
    const key = entry.thread ?? entry.id
    const members = this.entries.filter((other) => (other.thread ?? other.id) === key)
    const startedAt = Math.min(...members.map((member) => member.at))
    let previous: ActivityEntry | undefined
    for (const other of this.entries) {
      if (other.kind !== 'ask' || other.at >= startedAt || (other.thread ?? other.id) === key) continue
      if (!previous || other.at > previous.at) previous = other
    }
    if (!previous) return false
    const into = previous.thread ?? previous.id
    for (const member of members) member.thread = into
    this.rewrite()
    this.notify()
    return true
  }

  // ---------- removing ----------

  remove(id: string): void {
    const target = this.get(id)
    const before = this.entries.length
    this.entries = this.entries.filter((entry) => entry.id !== id)
    if (this.entries.length === before) return
    if (target?.audioFile) this.deleteAudioFile(target.audioFile)
    this.rewrite()
    this.notify()
  }

  clear(): void {
    for (const entry of this.entries) {
      if (entry.audioFile) this.deleteAudioFile(entry.audioFile)
    }
    this.entries = []
    this.open = null
    this.lastClosed = null
    try {
      if (existsSync(this.options.filePath)) unlinkSync(this.options.filePath)
    } catch {
      // Left as it is: the next write replaces it.
    }
    this.isDirty = false
    this.actionRun = null
    this.notify()
  }

  /** Writes anything not yet on disk (before the app quits). */
  flush(): void {
    if (this.rewriteTimer) clearTimeout(this.rewriteTimer)
    this.rewriteTimer = null
    if (this.isDirty) this.rewrite()
  }

  // ---------- inside ----------

  private commit(entry: ActivityEntry): void {
    this.entries.push(entry)
    const pruned = this.prune()
    if (this.isDirty || pruned) this.rewrite()
    else this.append(entry)
    this.notify()
  }

  /** The ask before this one: the conversation a continuing question joins. */
  private newestAsk(): ActivityEntry | undefined {
    let newest: ActivityEntry | undefined
    for (const entry of this.entries) if (entry.kind === 'ask' && (!newest || entry.at > newest.at)) newest = entry
    return newest
  }

  /** The newest ask while it can still gain a late card or action. */
  private lateEntry(): ActivityEntry | undefined {
    if (!this.lastClosed || this.now() - this.lastClosed.at > LATE_MS) return undefined
    return this.get(this.lastClosed.id)
  }

  /** An entry already on disk changed: the file is written out again in a moment (several changes, one write). */
  private markDirty(): void {
    this.isDirty = true
    if (this.rewriteTimer) return
    this.rewriteTimer = setTimeout(() => {
      this.rewriteTimer = null
      if (this.isDirty) this.rewrite()
    }, REWRITE_DELAY_MS)
    this.rewriteTimer.unref?.()
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }

  /** Drops what is too old or over the limit; true when something went. */
  private prune(): boolean {
    const oldest = this.now() - this.maxAgeMs
    const before = this.entries.length
    const kept: ActivityEntry[] = []
    const evicted: ActivityEntry[] = []
    for (const entry of this.entries) {
      if (entry.at >= oldest) kept.push(entry)
      else evicted.push(entry)
    }
    let finalEntries = kept
    if (kept.length > this.maxEntries) {
      const sorted = [...kept].sort((a, b) => a.at - b.at)
      const excess = sorted.slice(0, kept.length - this.maxEntries)
      evicted.push(...excess)
      finalEntries = sorted.slice(-this.maxEntries)
    }
    for (const drop of evicted) {
      if (drop.audioFile) this.deleteAudioFile(drop.audioFile)
    }
    this.entries = finalEntries
    return this.entries.length !== before
  }

  private cleanCard(card: AnswerCard): AnswerCard {
    // Only what a card needs to be shown again: not the id it was updated under, nor that it was still being drawn.
    const { id: _id, isLive: _isLive, shownStep: _shownStep, ...rest } = card as AnswerCard & { shownStep?: number }
    return maskDeep(rest) as AnswerCard
  }

  private clean(text: string | undefined, limit: number): string {
    const trimmed = (text ?? '').replace(/\s+/g, ' ').trim().slice(0, limit)
    return trimmed ? maskSecrets(trimmed).text : ''
  }

  private offFlagPath(): string {
    return `${this.options.filePath}.off`
  }

  private ensureFolder(): void {
    const folder = dirname(this.options.filePath)
    if (!existsSync(folder)) mkdirSync(folder, { recursive: true })
  }

  private append(entry: ActivityEntry): void {
    try {
      this.ensureFolder()
      appendFileSync(this.options.filePath, `${JSON.stringify(entry)}\n`, { mode: 0o600 })
    } catch {
      // A full disk shouldn't break answering; the history just misses this one.
    }
  }

  private rewrite(): void {
    try {
      this.ensureFolder()
      writeFileSync(this.options.filePath, this.entries.map((entry) => JSON.stringify(entry)).join('\n') + (this.entries.length ? '\n' : ''), { mode: 0o600 })
      this.isDirty = false
    } catch {
      // Tried again on the next change.
    }
  }

  private read(): ActivityEntry[] {
    try {
      return readFileSync(this.options.filePath, 'utf8')
        .split('\n')
        .flatMap((line): ActivityEntry[] => {
          if (!line.trim()) return []
          try {
            const entry = JSON.parse(line) as ActivityEntry
            return typeof entry?.id === 'string' && typeof entry.at === 'number' && (entry.kind === 'ask' || entry.kind === 'dictation' || entry.kind === 'action') ? [entry] : []
          } catch {
            // One damaged line (a crash mid-write) doesn't cost the rest.
            return []
          }
        })
    } catch {
      return []
    }
  }

  private deleteAudioFile(fileName: string): void {
    if (basename(fileName) !== fileName) return
    try {
      const path = join(this.audioDir, fileName)
      if (existsSync(path)) unlinkSync(path)
    } catch {
      // Best-effort cleanup
    }
  }

  private writeAudio(id: string, bytes: Uint8Array, mediaType: string): string | undefined {
    const ext = mediaType.startsWith('audio/mp4') ? 'm4a' : mediaType.startsWith('audio/ogg') ? 'ogg' : mediaType.startsWith('audio/wav') ? 'wav' : 'webm'
    const fileName = `${id.replace(/[^a-zA-Z0-9_-]/g, '')}.voice.${ext}`
    try {
      if (!existsSync(this.audioDir)) mkdirSync(this.audioDir, { recursive: true })
      writeFileSync(join(this.audioDir, fileName), bytes)
      return fileName
    } catch {
      return undefined
    }
  }
}

function sameWords(first: string, second: string): boolean {
  const flatten = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase()
  return flatten(first) === flatten(second)
}

/** Every string inside a card, with secrets masked. */
function maskDeep(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return maskSecrets(value).text
  if (depth > 8 || value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((item) => maskDeep(item, depth + 1))
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, maskDeep(inner, depth + 1)]))
}
