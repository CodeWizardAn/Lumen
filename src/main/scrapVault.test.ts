import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Conversation } from '../shared/conversations'
import type { ScrapItem } from '../shared/scraps'
import { ScrapVault, VAULT_DIRECTORY } from './scrapVault'

let home: string
let media: string
let scraps: ScrapItem[]
let logged: string[]

const store = {
  list: () => scraps.map((scrap) => ({ ...scrap })),
  filesOf: (id: string) => {
    const scrap = scraps.find((item) => item.id === id)
    return [scrap?.imageFile, scrap?.audioFile].filter((name): name is string => Boolean(name)).map((name) => join(media, name))
  },
  onChange: () => () => {}
}

function scrap(id: string, title: string, extra: Partial<ScrapItem> = {}): ScrapItem {
  return { id, at: new Date(2026, 10, 12, 9, 30).getTime(), category: 'idea', title, note: `Take on ${title}`, ...extra }
}

function newVault(): ScrapVault {
  return new ScrapVault({ settingFile: join(home, 'vault-folder'), store, home, log: (message) => logged.push(message) })
}

const notesIn = (folder: string): string[] => readdirSync(join(folder, VAULT_DIRECTORY)).filter((name) => name.endsWith('.md'))

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'wiser-vault-'))
  media = join(home, 'scraps-media')
  mkdirSync(media)
  scraps = []
  logged = []
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

describe('where a scrap\'s note is', () => {
  it('is the note inside the Wiser folder once it is written, and null before a folder is chosen', () => {
    scraps = [scrap('aaaaaaaa-1', 'Onboarding is slow')]
    const folder = join(home, 'Notes')
    mkdirSync(folder)
    const vault = newVault()
    expect(vault.noteFileOf('aaaaaaaa-1')).toBeNull()
    vault.choose(folder)
    expect(vault.noteFileOf('aaaaaaaa-1')).toBe(join(folder, VAULT_DIRECTORY, '2026-11-12 Onboarding is slow (aaaaaaaa).md'))
  })

  it('is null for a scrap with no note, and when the note was taken out of the folder', () => {
    scraps = [scrap('aaaaaaaa-1', 'Keep me')]
    const folder = join(home, 'Notes')
    mkdirSync(folder)
    const vault = newVault()
    vault.choose(folder)
    expect(vault.noteFileOf('unknown-id')).toBeNull()
    rmSync(vault.noteFileOf('aaaaaaaa-1')!)
    expect(vault.noteFileOf('aaaaaaaa-1')).toBeNull()
  })

  it('never follows a path out of the Wiser folder, even if the index says so', () => {
    scraps = [scrap('aaaaaaaa-1', 'Keep me')]
    const folder = join(home, 'Notes')
    mkdirSync(folder)
    const vault = newVault()
    vault.choose(folder)
    writeFileSync(join(folder, 'secret.md'), 'not Wiser\'s')
    const indexPath = join(folder, VAULT_DIRECTORY, '.wiser-sync.json')
    const index = JSON.parse(readFileSync(indexPath, 'utf8')) as { files: Record<string, { note: string }> }
    index.files['aaaaaaaa-1']!.note = '../secret.md'
    writeFileSync(indexPath, JSON.stringify(index))
    // Only the file's own name is followed, and no such note is inside the Wiser folder.
    expect(vault.noteFileOf('aaaaaaaa-1')).toBeNull()
  })
})

describe('the vault folder', () => {
  it('writes a note per scrap, with its picture and recording beside it, and then leaves things alone', () => {
    writeFileSync(join(media, 'a.webp'), 'picture')
    writeFileSync(join(media, 'a.voice.webm'), 'voice')
    scraps = [scrap('aaaaaaaa-1', 'Onboarding is slow', { imageFile: 'a.webp', audioFile: 'a.voice.webm', audioMs: 5000 })]
    const folder = join(home, 'Notes')
    mkdirSync(folder)
    const vault = newVault()
    expect(vault.choose(folder)).toEqual({ ok: true, folder })
    expect(notesIn(folder)).toEqual(['2026-11-12 Onboarding is slow (aaaaaaaa).md'])
    expect(readFileSync(join(folder, VAULT_DIRECTORY, 'media', 'a.webp'), 'utf8')).toBe('picture')
    expect(readFileSync(join(folder, VAULT_DIRECTORY, '2026-11-12 Onboarding is slow (aaaaaaaa).md'), 'utf8')).toContain('![Onboarding is slow](media/a.webp)')
    expect(vault.sync()).toEqual({ written: 0, removed: 0, left: 0 })
  })

  it('removes the note and its media when the scrap is deleted', () => {
    writeFileSync(join(media, 'a.webp'), 'picture')
    scraps = [scrap('aaaaaaaa-1', 'Keep me'), scrap('bbbbbbbb-2', 'Delete me', { imageFile: 'a.webp' })]
    const folder = join(home, 'Notes')
    mkdirSync(folder)
    const vault = newVault()
    vault.choose(folder)
    scraps = scraps.slice(0, 1)
    expect(vault.sync()).toEqual({ written: 0, removed: 1, left: 0 })
    expect(notesIn(folder)).toEqual(['2026-11-12 Keep me (aaaaaaaa).md'])
    expect(existsSync(join(folder, VAULT_DIRECTORY, 'media', 'a.webp'))).toBe(false)
  })

  it('brings a note up to date when the scrap changes, if they never touched it', () => {
    scraps = [scrap('aaaaaaaa-1', 'Idea')]
    const folder = join(home, 'Notes')
    mkdirSync(folder)
    const vault = newVault()
    vault.choose(folder)
    scraps = [scrap('aaaaaaaa-1', 'Idea', { note: 'A better take now' })]
    expect(vault.sync()).toEqual({ written: 1, removed: 0, left: 0 })
    expect(readFileSync(join(folder, VAULT_DIRECTORY, notesIn(folder)[0]!), 'utf8')).toContain('A better take now')
  })

  it('never overwrites or deletes a note they edited', () => {
    writeFileSync(join(media, 'a.webp'), 'picture')
    scraps = [scrap('aaaaaaaa-1', 'Edited by hand', { imageFile: 'a.webp' })]
    const folder = join(home, 'Notes')
    mkdirSync(folder)
    const vault = newVault()
    vault.choose(folder)
    const path = join(folder, VAULT_DIRECTORY, notesIn(folder)[0]!)
    writeFileSync(path, `${readFileSync(path, 'utf8')}\nMy own thoughts, added in Obsidian.\n`)

    scraps = [scrap('aaaaaaaa-1', 'Edited by hand', { note: 'Changed in Wiser', imageFile: 'a.webp' })]
    expect(vault.sync()).toEqual({ written: 0, removed: 0, left: 1 })
    expect(readFileSync(path, 'utf8')).toContain('My own thoughts')

    scraps = []
    expect(vault.sync()).toEqual({ written: 0, removed: 0, left: 1 })
    expect(readFileSync(path, 'utf8')).toContain('My own thoughts')
    expect(existsSync(join(folder, VAULT_DIRECTORY, 'media', 'a.webp'))).toBe(true)
  })

  it('leaves a file that was never Wiser\'s, even with the same name', () => {
    scraps = [scrap('aaaaaaaa-1', 'Same name')]
    const folder = join(home, 'Notes')
    mkdirSync(join(folder, VAULT_DIRECTORY), { recursive: true })
    const theirs = join(folder, VAULT_DIRECTORY, '2026-11-12 Same name (aaaaaaaa).md')
    writeFileSync(theirs, 'their file')
    const vault = newVault()
    vault.choose(folder)
    expect(readFileSync(theirs, 'utf8')).toBe('their file')
    scraps = []
    vault.sync()
    expect(readFileSync(theirs, 'utf8')).toBe('their file')
  })

  // Mac paths (/etc, the home folder): the scrapbook folder is a Mac feature.
  it.skipIf(process.platform !== 'darwin')('refuses a folder outside their home, or one it cannot write to, and changes nothing', () => {
    const vault = newVault()
    expect(vault.choose('/etc')).toEqual({ ok: false, reason: 'Pick a folder inside your home folder, or on an external drive.' })
    const aFile = join(home, 'not-a-folder')
    writeFileSync(aFile, 'x')
    expect(vault.choose(aFile)).toEqual({ ok: false, reason: "Wiser can't write to that folder." })
    expect(vault.chosenFolder()).toBeNull()
    expect(logged.join('\n')).not.toContain(home)
  })

  it('remembers the folder, and forgetting it leaves the notes where they are', () => {
    scraps = [scrap('aaaaaaaa-1', 'Stays')]
    const folder = join(home, 'Notes')
    mkdirSync(folder)
    newVault().choose(folder)
    const again = newVault()
    expect(again.chosenFolder()).toBe(folder)
    again.forget()
    expect(newVault().chosenFolder()).toBeNull()
    expect(notesIn(folder)).toHaveLength(1)
    expect(again.sync()).toBeNull()
  })
})

describe('conversations in the vault', () => {
  const day = new Date(2026, 10, 12, 9, 0).getTime()
  let conversations: Conversation[] = []
  const conversation = (id: string, title: string, at: number): Conversation => ({
    id,
    startedAt: at,
    endedAt: at + 120_000,
    title,
    entries: [
      { id, at, kind: 'ask', heard: title, said: 'Here is the picture.', cards: [{ kind: 'diagram', title: 'Two Sum hash map', steps: ['Walk the array', 'Look up target minus x'] } as never] },
      { id: `${id}-2`, at: at + 120_000, kind: 'ask', heard: 'Explain step 2', said: 'It looks up the target.', thread: id }
    ]
  })
  const withConversations = (): ScrapVault =>
    new ScrapVault({ settingFile: join(home, 'vault-folder'), store, conversations: { list: () => conversations, onChange: () => () => {} }, home, log: (message) => logged.push(message) })

  beforeEach(() => {
    conversations = [conversation('cccccccc-1', 'Visualize this problem', day)]
    scraps = [scrap('aaaaaaaa-1', 'Two Sum trick', { at: day + 60_000 })]
  })

  it('writes each conversation as a note linking the day and what was saved during it, and the day linking both', () => {
    const folder = join(home, 'Notes')
    mkdirSync(folder)
    withConversations().choose(folder)
    const note = readFileSync(join(folder, VAULT_DIRECTORY, 'Conversations', '2026-11-12 Visualize this problem (cccccccc).md'), 'utf8')
    expect(note).toContain('type: conversation')
    expect(note).toContain('**You:** Explain step 2')
    expect(note).toContain('> [!example] Diagram: Two Sum hash map')
    expect(note).toContain('> Walk the array')
    expect(note).toContain('[[2026-11-12 Wiser]]')
    expect(note).toContain('- [[2026-11-12 Two Sum trick (aaaaaaaa)]]')
    const dayNote = readFileSync(join(folder, VAULT_DIRECTORY, 'Days', '2026-11-12 Wiser.md'), 'utf8')
    expect(dayNote).toContain('[[2026-11-12 Visualize this problem (cccccccc)]] · 2 questions')
    expect(dayNote).toContain('[[2026-11-12 Two Sum trick (aaaaaaaa)]]')
  })

  it('leaves a conversation note they edited, and removes one whose conversation is gone unless edited', () => {
    const folder = join(home, 'Notes')
    mkdirSync(folder)
    const vault = withConversations()
    vault.choose(folder)
    const conversationsFolder = join(folder, VAULT_DIRECTORY, 'Conversations')
    const edited = join(conversationsFolder, '2026-11-12 Visualize this problem (cccccccc).md')
    writeFileSync(edited, 'My own notes on this.')
    conversations = [conversation('cccccccc-1', 'Visualize this problem', day), conversation('dddddddd-1', 'Draw an engine', day + 3_600_000)]
    vault.sync()
    expect(readFileSync(edited, 'utf8')).toBe('My own notes on this.')
    expect(existsSync(join(conversationsFolder, '2026-11-12 Draw an engine (dddddddd).md'))).toBe(true)
    conversations = []
    vault.sync()
    expect(existsSync(edited)).toBe(true)
    expect(existsSync(join(conversationsFolder, '2026-11-12 Draw an engine (dddddddd).md'))).toBe(false)
  })
})
