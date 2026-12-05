import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { inferScrapCategory, isScrapCategory, linkSite, type MorningThread, type ScrapCategory, type ScrapItem, type ScrapSummary } from '../shared/scraps'
import { keepableLink } from './browserLink'
import { maskSecrets } from './secretScan'

/**
 * Local-first second brain for Wiser: saves user scraps (voice brain-dumps,
 * saved notes, and optional circled visual crops) in userData/scraps.json +
 * userData/scraps/<id>.<ext>. Never uploads images for background storage.
 */

const MAX_SCRAPS = 300
const MAX_TITLE_LENGTH = 100
const MAX_NOTE_LENGTH = 2_000
/** A long brain dump is kept whole up to here. */
const MAX_SAID_LENGTH = 6_000
/** About ten minutes of speech; a longer recording isn't kept (the words still are). */
const MAX_AUDIO_BYTES = 8_000_000
const AUDIO_EXTENSIONS: Record<string, string> = { webm: 'audio/webm', ogg: 'audio/ogg', m4a: 'audio/mp4', wav: 'audio/wav' }
/**
 * The newest scraps sent in full with every question, so "the thing I just saved" needs no search. Older ones are
 * found through the index (index()), which Wiser reads only when it is looking for something: 40 in full went with
 * every question, whatever it was about.
 */
const MAX_SUMMARIES = 12
/** How much of a scrap's note its line in the index keeps. */
const INDEX_NOTE_LENGTH = 160

export interface ScrapStoreOptions {
  filePath: string
  imagesDir?: string
  threadPath?: string
  now?: () => number
  newId?: () => string
  maxScraps?: number
}

export interface AddScrapParams {
  category?: ScrapCategory
  title?: string
  note: string
  /** Their own words, word for word. */
  said?: string | null
  sourceApp?: string
  /** The page it came from; anything but a plain web address is dropped. */
  url?: string | null
  image?: { bytes: Uint8Array; mediaType: string } | null
  /** Their recording, when they said it out loud. */
  audio?: { bytes: Uint8Array; mediaType: string; durationMs: number } | null
}

export class ScrapStore {
  private scraps: ScrapItem[]
  private listeners = new Set<() => void>()
  private readonly imagesDir: string
  private readonly threadPath: string
  private readonly now: () => number
  private readonly newId: () => string
  private readonly maxScraps: number

  constructor(private readonly options: ScrapStoreOptions) {
    this.imagesDir = options.imagesDir ?? join(dirname(options.filePath), 'scraps')
    this.threadPath = options.threadPath ?? join(dirname(options.filePath), 'morning-thread.json')
    this.now = options.now ?? Date.now
    this.newId = options.newId ?? randomUUID
    this.maxScraps = options.maxScraps ?? MAX_SCRAPS
    this.scraps = this.read()
  }

  /** Newest first. Pass `withImages: true` to hydrate local thumbnail data URLs for Hub/overlay display. */
  list(withImages = false): ScrapItem[] {
    return [...this.scraps]
      .sort((a, b) => b.at - a.at)
      .map((scrap) => (withImages ? this.hydrateImage(scrap) : { ...scrap }))
  }

  get(id: string, withImage = true): ScrapItem | undefined {
    const scrap = this.scraps.find((item) => item.id === id)
    if (!scrap) return undefined
    return withImage ? this.hydrateImage(scrap) : { ...scrap }
  }

  /** Compact index sent with questions so Wiser can recall older scraps in natural language. */
  summaries(limit = MAX_SUMMARIES): ScrapSummary[] {
    return this.list(false)
      .slice(0, limit)
      .map((scrap) => ({
        id: scrap.id,
        at: scrap.at,
        category: scrap.category,
        title: scrap.title,
        // The site, not the address: enough for "the one from Amazon", and the rest of the link stays on this Mac.
        // The start of what they said, so "that thought about pricing" finds it by their own words.
        note: [
          scrap.note.slice(0, 180),
          scrap.url && linkSite(scrap.url) ? `(from ${linkSite(scrap.url)})` : '',
          scrap.said && scrap.said !== scrap.note ? `They said: "${scrap.said.replace(/\s+/g, ' ').slice(0, 160)}"` : ''
        ]
          .filter(Boolean)
          .join(' '),
        ...(scrap.imageFile ? { hasImage: true } : {})
      }))
  }

  /** How many scraps they have. */
  count(): number {
    return this.list(false).length
  }

  /** One short line for every scrap, newest first: what Wiser looks through to find an older one (look_through_saves). */
  index(): ScrapSummary[] {
    return this.summaries(this.maxScraps).map((summary) => ({ ...summary, note: summary.note.slice(0, INDEX_NOTE_LENGTH) }))
  }

  add(params: AddScrapParams): ScrapItem | null {
    const rawNote = maskSecrets(params.note.replace(/\s+/g, ' ').trim()).text.slice(0, MAX_NOTE_LENGTH)
    const rawTitle = params.title ? maskSecrets(params.title.replace(/\s+/g, ' ').trim()).text.slice(0, MAX_TITLE_LENGTH) : ''
    if (!rawNote && !rawTitle && !params.image) return null

    const url = params.url ? keepableLink(params.url) : null
    // Their words as they said them (only secrets masked), so recall can quote them back.
    const said = params.said ? maskSecrets(params.said.trim()).text.slice(0, MAX_SAID_LENGTH) : ''
    const id = this.newId()
    const category = isScrapCategory(params.category) ? params.category : inferScrapCategory(`${rawTitle} ${rawNote}`)
    const title = rawTitle || deriveTitle(rawNote) || 'Visual scrap'
    const note = rawNote || title

    let imageFile: string | undefined
    if (params.image && params.image.bytes.length > 0) {
      imageFile = this.writeImage(id, params.image.bytes, params.image.mediaType)
    }

    let audioFile: string | undefined
    if (params.audio && params.audio.bytes.length > 0 && params.audio.bytes.length <= MAX_AUDIO_BYTES) {
      audioFile = this.writeAudio(id, params.audio.bytes, params.audio.mediaType)
    }

    const scrap: ScrapItem = {
      id,
      at: this.now(),
      category,
      title,
      note,
      ...(params.sourceApp ? { sourceApp: params.sourceApp.trim().slice(0, 60) } : {}),
      ...(url ? { url } : {}),
      ...(said ? { said } : {}),
      ...(imageFile ? { imageFile } : {}),
      ...(audioFile ? { audioFile, audioMs: Math.round(params.audio?.durationMs ?? 0) } : {})
    }

    this.scraps.push(scrap)
    this.enforceLimit()
    this.write()
    this.notify()
    return this.hydrateImage(scrap)
  }

  remove(id: string): boolean {
    const index = this.scraps.findIndex((item) => item.id === id)
    if (index === -1) return false
    const [removed] = this.scraps.splice(index, 1)
    if (removed?.imageFile) this.deleteImageFile(removed.imageFile)
    if (removed?.audioFile) this.deleteImageFile(removed.audioFile)
    this.write()
    this.notify()
    return true
  }

  /** Updates the user-written note on an existing scrap and persists it. */
  updateNote(id: string, note: string): ScrapItem | null {
    const scrap = this.scraps.find((item) => item.id === id)
    if (!scrap) return null
    scrap.note = maskSecrets(note.trim()).text.slice(0, MAX_NOTE_LENGTH)
    this.write()
    this.notify()
    return this.hydrateImage(scrap)
  }

  clear(): void {
    this.scraps = []
    try {
      rmSync(this.imagesDir, { recursive: true, force: true })
    } catch {
      // Ignore cleanup failures.
    }
    this.write()
    this.notify()
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  readCachedThread(): MorningThread | null {
    try {
      if (!existsSync(this.threadPath)) return null
      const parsed = JSON.parse(readFileSync(this.threadPath, 'utf8')) as Partial<MorningThread>
      if (
        typeof parsed?.id === 'string' &&
        typeof parsed?.dateKey === 'string' &&
        typeof parsed?.signature === 'string' &&
        typeof parsed?.title === 'string' &&
        typeof parsed?.summary === 'string' &&
        typeof parsed?.prompt === 'string' &&
        Array.isArray(parsed?.scrapIds)
      ) {
        return parsed as MorningThread
      }
    } catch {
      // Corrupt cache: regenerate cleanly.
    }
    return null
  }

  writeCachedThread(thread: MorningThread): void {
    try {
      mkdirSync(dirname(this.threadPath), { recursive: true })
      writeFileSync(this.threadPath, JSON.stringify(thread))
    } catch {
      // Best-effort cache write.
    }
  }

  private enforceLimit(): void {
    if (this.scraps.length <= this.maxScraps) return
    const sortedOldestFirst = [...this.scraps].sort((a, b) => a.at - b.at)
    const dropCount = sortedOldestFirst.length - this.maxScraps
    const toDrop = sortedOldestFirst.slice(0, dropCount)
    const dropIds = new Set(toDrop.map((item) => item.id))
    for (const item of toDrop) {
      if (item.imageFile) this.deleteImageFile(item.imageFile)
      if (item.audioFile) this.deleteImageFile(item.audioFile)
    }
    this.scraps = this.scraps.filter((item) => !dropIds.has(item.id))
  }

  private hydrateImage(scrap: ScrapItem): ScrapItem {
    if (!scrap.imageFile) return { ...scrap }
    const safeName = basename(scrap.imageFile)
    if (safeName !== scrap.imageFile) return { ...scrap, imageFile: undefined }
    const fullPath = join(this.imagesDir, safeName)
    try {
      const bytes = readFileSync(fullPath)
      const mime = safeName.endsWith('.png') ? 'image/png' : safeName.endsWith('.jpg') ? 'image/jpeg' : 'image/webp'
      return { ...scrap, imageDataUrl: `data:${mime};base64,${bytes.toString('base64')}` }
    } catch {
      return { ...scrap }
    }
  }

  /** The recording as a data URL, loaded only when it's about to be played or shown on a card. */
  audioDataUrl(id: string): string | null {
    const fileName = this.scraps.find((item) => item.id === id)?.audioFile
    if (!fileName || basename(fileName) !== fileName) return null
    const mime = AUDIO_EXTENSIONS[fileName.split('.').pop() ?? ''] ?? 'audio/webm'
    try {
      return `data:${mime};base64,${readFileSync(join(this.imagesDir, fileName)).toString('base64')}`
    } catch {
      return null
    }
  }

  /** Files that belong to this scrap (picture, recording), for an export. */
  filesOf(id: string): string[] {
    const scrap = this.scraps.find((item) => item.id === id)
    return [scrap?.imageFile, scrap?.audioFile].filter((name): name is string => Boolean(name) && basename(name!) === name).map((name) => join(this.imagesDir, name))
  }

  private writeAudio(id: string, bytes: Uint8Array, mediaType: string): string | undefined {
    const ext = mediaType.startsWith('audio/mp4') ? 'm4a' : mediaType.startsWith('audio/ogg') ? 'ogg' : mediaType.startsWith('audio/wav') ? 'wav' : 'webm'
    const fileName = `${id.replace(/[^a-zA-Z0-9_-]/g, '')}.voice.${ext}`
    try {
      mkdirSync(this.imagesDir, { recursive: true })
      writeFileSync(join(this.imagesDir, fileName), bytes)
      return fileName
    } catch {
      return undefined
    }
  }

  private writeImage(id: string, bytes: Uint8Array, mediaType: string): string | undefined {
    const ext = mediaType === 'image/png' ? 'png' : mediaType === 'image/jpeg' ? 'jpg' : 'webp'
    const fileName = `${id.replace(/[^a-zA-Z0-9_-]/g, '')}.${ext}`
    try {
      mkdirSync(this.imagesDir, { recursive: true })
      writeFileSync(join(this.imagesDir, fileName), bytes)
      return fileName
    } catch {
      return undefined
    }
  }

  private deleteImageFile(fileName: string): void {
    const safeName = basename(fileName)
    if (safeName !== fileName) return
    try {
      unlinkSync(join(this.imagesDir, safeName))
    } catch {
      // Missing file already deleted.
    }
  }

  private read(): ScrapItem[] {
    try {
      if (!existsSync(this.options.filePath)) return []
      const parsed = JSON.parse(readFileSync(this.options.filePath, 'utf8')) as unknown
      if (!Array.isArray(parsed)) return []
      return parsed.filter(
        (item): item is ScrapItem =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.at === 'number' &&
          isScrapCategory(item.category) &&
          typeof item.title === 'string' &&
          typeof item.note === 'string'
      ).map((item) => {
        // A hand-edited file can't smuggle in a link that isn't a web page.
        const { url, said, audioFile, audioMs, ...rest } = item
        const link = typeof url === 'string' ? keepableLink(url) : null
        const voice = typeof audioFile === 'string' && basename(audioFile) === audioFile ? { audioFile, audioMs: typeof audioMs === 'number' ? audioMs : 0 } : {}
        return { ...rest, ...(link ? { url: link } : {}), ...(typeof said === 'string' && said ? { said } : {}), ...voice }
      })
    } catch {
      return []
    }
  }

  private write(): void {
    try {
      mkdirSync(dirname(this.options.filePath), { recursive: true })
      const serializable = this.scraps.map(({ imageDataUrl: _ignored, ...rest }) => rest)
      writeFileSync(this.options.filePath, JSON.stringify(serializable))
    } catch {
      // Ignore write failures cleanly.
    }
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}

function deriveTitle(note: string): string {
  const clean = note.replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  const firstSentence = clean.split(/[.!?]\s/)[0] ?? clean
  if (firstSentence.length <= 54) return firstSentence
  return `${firstSentence.slice(0, 51).trimEnd()}…`
}
