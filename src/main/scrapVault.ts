import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { Conversation } from '../shared/conversations'
import { localDayKey, type ScrapItem } from '../shared/scraps'
import { conversationNote, conversationNoteFileName, dayNote, dayNoteFileName, SAVED_DURING_GRACE_MS, type DayContents } from './conversationNote'
import { capsuleToMarkdown, sanitizeFileName, type ProjectCapsule } from './projectCapsuleStore'
import { isVaultFolderAllowed, scrapNote, scrapNoteFileName } from './scrapNote'

/**
 * A folder of Markdown notes, one per scrap, that stays in step with the scrapbook: save something and its note appears
 * (with its picture and recording in media/), delete it and the note goes. Beside them, Wiser's memory: a note for each
 * conversation (Conversations/) and for each day (Days/), linked to each other and to the scraps, so it reads as one
 * notebook in Obsidian. It opens in Obsidian, Notes or anything that reads a folder. Wiser only ever writes inside a "Wiser"
 * folder in the one they chose, and it is careful with what is there: a note they edited, or a file Wiser didn't write,
 * is left exactly as it is and is never deleted.
 */

/** Inside the folder they pick, so a notes vault's own files are never mixed up with these. */
export const VAULT_DIRECTORY = 'Wiser'
const INDEX_FILE = '.wiser-sync.json'
const CONVERSATIONS_DIRECTORY = 'Conversations'
const DAYS_DIRECTORY = 'Days'
const SYNC_DELAY_MS = 600

interface VaultStore {
  list(withImages: boolean): ScrapItem[]
  filesOf(id: string): string[]
  onChange(listener: () => void): () => void
}

/** What Wiser last wrote for a scrap: the note's name and a fingerprint of its text, and the media copied beside it. */
interface IndexEntry {
  note: string
  hash: string
  media: string[]
}

interface VaultIndex {
  files: Record<string, IndexEntry>
}

export interface VaultSyncResult {
  written: number
  removed: number
  /** Notes (or files) left alone because they were edited, or were never Wiser's. */
  left: number
}

/** The conversations in their history (activityLog.ts), newest first. */
interface ConversationSource {
  list(): Conversation[]
  onChange(listener: () => void): () => void
}

/** A note Wiser keeps in step: `key` is what it is about (a conversation's id, a day), `name` its file name. */
interface MirroredNote {
  key: string
  name: string
  text: string
}

export interface ScrapVaultOptions {
  /** Where the chosen folder is remembered. */
  settingFile: string
  store: VaultStore
  /** Written as notes too when given. */
  conversations?: ConversationSource
  /** Folders are only allowed inside it (or on an external drive). */
  home: string
  log: (message: string) => void
  platform?: NodeJS.Platform
}

const fingerprint = (text: string): string => createHash('sha256').update(text).digest('hex')

export class ScrapVault {
  private folder: string | null
  private timer: NodeJS.Timeout | null = null
  private unsubscribe: (() => void) | null = null
  private unsubscribeConversations: (() => void) | null = null

  constructor(private readonly options: ScrapVaultOptions) {
    this.folder = this.readSetting()
  }

  /** The folder they chose, or null. */
  chosenFolder(): string | null {
    return this.folder
  }

  /** Where this scrap's note is on this Mac, or null: no folder chosen, not written yet (the sync runs a moment after a save), or taken away. */
  noteFileOf(id: string): string | null {
    const chosen = this.folder
    if (!chosen) return null
    const root = join(chosen, VAULT_DIRECTORY)
    const entry = this.readIndex(root).files[id]
    if (!entry) return null
    // The index is a file on disk: only a name inside the Wiser folder is ever followed.
    const path = join(root, basename(entry.note))
    return existsSync(path) ? path : null
  }

  getProjectsDirectory(): string {
    const chosen = this.folder ?? join(this.options.home, 'Documents')
    return join(chosen, VAULT_DIRECTORY, 'Projects')
  }

  /**
   * Mirrors a ProjectCapsule into ~/Documents/Wiser/Projects/<projectName>.md
   * with SHA-256 fingerprint protection against overwriting manual user edits.
   */
  mirrorCapsuleToMarkdown(capsule: ProjectCapsule): { path: string; skipped: boolean; reason?: string } | null {
    const chosen = this.folder ?? join(this.options.home, 'Documents')
    const root = join(chosen, VAULT_DIRECTORY, 'Projects')
    try {
      mkdirSync(root, { recursive: true })
      const fileName = `${sanitizeFileName(capsule.projectName)}.md`
      const targetPath = join(root, fileName)
      const indexPath = join(root, '.wiser-capsule-sync.json')

      let fingerprints: Record<string, string> = {}
      if (existsSync(indexPath)) {
        try {
          fingerprints = (JSON.parse(readFileSync(indexPath, 'utf8')) as { fingerprints?: Record<string, string> }).fingerprints ?? {}
        } catch {}
      }

      const markdown = capsuleToMarkdown(capsule)
      const newHash = fingerprint(markdown)

      if (existsSync(targetPath)) {
        const currentContent = readFileSync(targetPath, 'utf8')
        const currentHash = fingerprint(currentContent)
        const lastHash = fingerprints[fileName]
        if (lastHash && currentHash !== lastHash) {
          return {
            path: targetPath,
            skipped: true,
            reason: 'User manual edits detected; skipping overwrite.'
          }
        }
      }

      writeFileSync(targetPath, markdown, 'utf8')
      fingerprints[fileName] = newHash
      writeFileSync(indexPath, JSON.stringify({ fingerprints }, null, 2), 'utf8')
      return { path: targetPath, skipped: false }
    } catch (error) {
      this.options.log(`failed to mirror capsule to markdown: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }

  /** Mirrors now (soon after launch) and after every change to the scrapbook. */
  start(): void {
    this.unsubscribe ??= this.options.store.onChange(() => this.schedule())
    this.unsubscribeConversations ??= this.options.conversations?.onChange(() => this.schedule()) ?? null
    this.schedule()
  }

  stop(): void {
    this.unsubscribe?.()
    this.unsubscribe = null
    this.unsubscribeConversations?.()
    this.unsubscribeConversations = null
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  /** Starts mirroring into a folder they picked. Nothing changes if it can't be used. */
  choose(folder: string): { ok: true; folder: string } | { ok: false; reason: string } {
    if (!isVaultFolderAllowed(folder, this.options.home, this.options.platform)) {
      return { ok: false, reason: 'Pick a folder inside your home folder, or on an external drive.' }
    }
    const previous = this.folder
    this.folder = folder
    if (!this.sync()) {
      this.folder = previous
      return { ok: false, reason: "Wiser can't write to that folder." }
    }
    this.saveSetting(folder)
    return { ok: true, folder }
  }

  /** Stops mirroring. Everything already written stays: it is theirs now. */
  forget(): void {
    this.folder = null
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    try {
      rmSync(this.options.settingFile, { force: true })
    } catch {
      // The choice just doesn't stick.
    }
  }

  /** One pass: write what is missing or out of date, remove what was deleted. Null if the folder can't be used. */
  sync(): VaultSyncResult | null {
    const chosen = this.folder
    if (!chosen) return null
    const root = join(chosen, VAULT_DIRECTORY)
    const mediaDirectory = join(root, 'media')
    const result: VaultSyncResult = { written: 0, removed: 0, left: 0 }
    try {
      mkdirSync(mediaDirectory, { recursive: true })
      const previous = this.readIndex(root)
      const next: VaultIndex = { files: {} }
      const scraps = this.options.store.list(false)
      const live = new Set(scraps.map((scrap) => scrap.id))

      for (const scrap of scraps) {
        const name = scrapNoteFileName(scrap)
        const text = scrapNote(scrap)
        const wanted = fingerprint(text)
        const before = previous.files[scrap.id]
        const media = this.copyMedia(scrap, mediaDirectory)
        // Its name changed (the title was edited): the old note goes, if it is still exactly what Wiser wrote.
        if (before && before.note !== name) this.removeNote(root, before, result)
        const target = join(root, name)
        if (!existsSync(target)) {
          writeFileSync(target, text)
          result.written += 1
          next.files[scrap.id] = { note: name, hash: wanted, media }
          continue
        }
        const current = fingerprint(readFileSync(target, 'utf8'))
        if (current === wanted) {
          next.files[scrap.id] = { note: name, hash: wanted, media }
        } else if (before && before.note === name && current === before.hash) {
          // Still what Wiser wrote last time, and the scrap has changed since: bring it up to date.
          writeFileSync(target, text)
          result.written += 1
          next.files[scrap.id] = { note: name, hash: wanted, media }
        } else {
          // Edited, or not Wiser's: never overwritten, and (not claimed here) never deleted later.
          result.left += 1
          if (before && before.note === name) next.files[scrap.id] = { note: name, hash: before.hash, media }
        }
      }

      for (const [id, entry] of Object.entries(previous.files)) {
        if (!live.has(id)) this.removeNote(root, entry, result)
      }
      writeFileSync(join(root, INDEX_FILE), JSON.stringify(next, null, 2))
      if (this.options.conversations) {
        const { conversations, days } = this.memoryNotes(this.options.conversations.list(), scraps)
        this.mirror(join(root, CONVERSATIONS_DIRECTORY), conversations, result)
        this.mirror(join(root, DAYS_DIRECTORY), days, result)
      }
    } catch (error) {
      // The code only (EACCES, ENOSPC...): a path would put their folder names in the log.
      this.options.log(`vault: could not write (${(error as NodeJS.ErrnoException).code ?? 'error'})`)
      return null
    }
    if (result.written || result.removed || result.left) this.options.log(`vault: wrote ${result.written}, removed ${result.removed}, left ${result.left} alone`)
    return result
  }

  /** Each conversation's note, linking what was saved during it, and each day's, linking that day's conversations and saves. */
  private memoryNotes(conversations: Conversation[], scraps: ScrapItem[]): { conversations: MirroredNote[]; days: MirroredNote[] } {
    const byDay = new Map<string, DayContents>()
    const dayOf = (at: number): DayContents => {
      const dayKey = localDayKey(at)
      const day = byDay.get(dayKey) ?? { dayKey, conversations: [], saves: [] }
      byDay.set(dayKey, day)
      return day
    }
    const conversationNotes = [...conversations].reverse().map((conversation): MirroredNote => {
      const name = conversationNoteFileName(conversation)
      const savedDuring = scraps
        .filter((scrap) => scrap.at >= conversation.startedAt && scrap.at <= conversation.endedAt + SAVED_DURING_GRACE_MS)
        .sort((a, b) => a.at - b.at)
        .map((scrap) => scrapNoteFileName(scrap))
      dayOf(conversation.startedAt).conversations.push({ fileName: name, questions: conversation.entries.length })
      return { key: conversation.id, name, text: conversationNote(conversation, savedDuring) }
    })
    for (const scrap of [...scraps].sort((a, b) => a.at - b.at)) dayOf(scrap.at).saves.push({ fileName: scrapNoteFileName(scrap) })
    const days = [...byDay.values()].map((day): MirroredNote => ({ key: day.dayKey, name: dayNoteFileName(day.dayKey), text: dayNote(day) }))
    return { conversations: conversationNotes, days }
  }

  /**
   * Keeps a folder of notes in step with `notes`, by the same rules as the scrap notes: written when missing or still as
   * Wiser left it, left alone once edited, and removed when what it was about is gone, unless it was edited.
   */
  private mirror(folder: string, notes: MirroredNote[], result: VaultSyncResult): void {
    mkdirSync(folder, { recursive: true })
    const previous = this.readIndex(folder)
    const next: VaultIndex = { files: {} }
    const live = new Set(notes.map((note) => note.key))
    for (const note of notes) {
      const wanted = fingerprint(note.text)
      const before = previous.files[note.key]
      if (before && before.note !== note.name) this.removeNote(folder, before, result)
      const target = join(folder, note.name)
      const current = existsSync(target) ? fingerprint(readFileSync(target, 'utf8')) : null
      if (current === wanted) {
        next.files[note.key] = { note: note.name, hash: wanted, media: [] }
      } else if (current === null || (before && before.note === note.name && current === before.hash)) {
        writeFileSync(target, note.text)
        result.written += 1
        next.files[note.key] = { note: note.name, hash: wanted, media: [] }
      } else {
        result.left += 1
        if (before && before.note === note.name) next.files[note.key] = before
      }
    }
    for (const [key, entry] of Object.entries(previous.files)) {
      if (!live.has(key)) this.removeNote(folder, entry, result)
    }
    writeFileSync(join(folder, INDEX_FILE), JSON.stringify(next, null, 2))
  }

  /** Removes a scrap's note and the media Wiser copied for it, unless the note was edited since. */
  private removeNote(root: string, entry: IndexEntry, result: VaultSyncResult): void {
    const path = join(root, basename(entry.note))
    if (existsSync(path)) {
      if (fingerprint(readFileSync(path, 'utf8')) !== entry.hash) {
        result.left += 1
        return
      }
      rmSync(path, { force: true })
      result.removed += 1
    }
    for (const file of entry.media) rmSync(join(root, 'media', basename(file)), { force: true })
  }

  private copyMedia(scrap: ScrapItem, mediaDirectory: string): string[] {
    const copied: string[] = []
    for (const source of this.options.store.filesOf(scrap.id)) {
      const destination = join(mediaDirectory, basename(source))
      if (!existsSync(destination) && existsSync(source)) copyFileSync(source, destination)
      if (existsSync(destination)) copied.push(basename(source))
    }
    return copied
  }

  private readIndex(root: string): VaultIndex {
    try {
      const parsed = JSON.parse(readFileSync(join(root, INDEX_FILE), 'utf8')) as Partial<VaultIndex>
      return { files: parsed.files && typeof parsed.files === 'object' ? parsed.files : {} }
    } catch {
      return { files: {} }
    }
  }

  private schedule(): void {
    if (!this.folder) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.sync()
    }, SYNC_DELAY_MS)
    this.timer.unref?.()
  }

  private readSetting(): string | null {
    try {
      const stored = readFileSync(this.options.settingFile, 'utf8').trim()
      return stored && isVaultFolderAllowed(stored, this.options.home, this.options.platform) && statSync(stored).isDirectory() ? stored : null
    } catch {
      return null
    }
  }

  private saveSetting(folder: string): void {
    try {
      writeFileSync(this.options.settingFile, folder)
    } catch {
      // The choice just doesn't stick.
    }
  }
}
