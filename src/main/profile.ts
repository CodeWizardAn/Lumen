import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, ipcMain, type WebContents } from 'electron'
import { PROFILE_GET_CHANNEL, PROFILE_SET_CHANNEL, type ProfileUse, type UserProfile } from '../shared/ipc'

/**
 * What the buddy knows about the user: their name and main use (told in the
 * welcome window) and a few one-line notes of what they did together lately.
 * Kept in userData on their Mac; sent along with each question so answers can
 * be personal ("Back on the trig sheet?").
 */

const PROFILE_USES: readonly ProfileUse[] = ['study', 'code', 'design', 'work', 'everything']
const MAX_NAME_LENGTH = 40
/** A handful is enough to say "back on that?"; more would only cost tokens. */
const MAX_MEMORIES = 6
const MAX_MEMORY_LENGTH = 140

export interface Memory {
  /** Unix ms. */
  at: number
  note: string
}

interface StoredProfile extends UserProfile {
  memories: Memory[]
}

function profilePath(): string {
  return join(app.getPath('userData'), 'profile.json')
}

export function readProfile(): StoredProfile {
  try {
    const stored = JSON.parse(readFileSync(profilePath(), 'utf8')) as Partial<StoredProfile>
    return {
      name: typeof stored.name === 'string' && stored.name.trim() ? stored.name.trim().slice(0, MAX_NAME_LENGTH) : null,
      use: PROFILE_USES.find((use) => use === stored.use) ?? null,
      memories: Array.isArray(stored.memories)
        ? stored.memories.filter((memory) => typeof memory?.note === 'string' && typeof memory.at === 'number').slice(-MAX_MEMORIES)
        : []
    }
  } catch {
    return { name: null, use: null, memories: [] }
  }
}

function writeProfile(profile: StoredProfile): void {
  writeFileSync(profilePath(), JSON.stringify(profile))
}

/** One line about something they just did together (from the server, after an answer). */
export function remember(note: string): void {
  const trimmedNote = note.replace(/\s+/g, ' ').trim().slice(0, MAX_MEMORY_LENGTH)
  if (!trimmedNote) return
  const profile = readProfile()
  writeProfile({ ...profile, memories: [...profile.memories, { at: Date.now(), note: trimmedNote }].slice(-MAX_MEMORIES) })
}

/** Updates name/use in userData while preserving existing conversation memories. */
export function updateProfile(update: UserProfile): StoredProfile {
  const name = typeof update?.name === 'string' && update.name.trim() ? update.name.trim().slice(0, MAX_NAME_LENGTH) : null
  const use = PROFILE_USES.find((candidate) => candidate === update?.use) ?? null
  const next = { ...readProfile(), name, use }
  writeProfile(next)
  return next
}

/** Only Wiser's own windows (welcome, tour) may read or change it. */
export function handleProfile(isWiserWindow: (sender: WebContents) => boolean, log: (message: string) => void): void {
  ipcMain.handle(PROFILE_GET_CHANNEL, (event): UserProfile => {
    if (!isWiserWindow(event.sender)) throw new Error('Not a Wiser window')
    const { name, use } = readProfile()
    return { name, use }
  })
  ipcMain.handle(PROFILE_SET_CHANNEL, (event, update: UserProfile) => {
    if (!isWiserWindow(event.sender)) throw new Error('Not a Wiser window')
    const next = updateProfile(update)
    // Names are personal: only whether one was given.
    log(`profile saved (${next.name ? 'name' : 'no name'}, ${next.use ?? 'no use'})`)
  })
}
