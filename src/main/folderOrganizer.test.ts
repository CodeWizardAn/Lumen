import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Electron's folders point at a temp Downloads and a temp app-data folder (for the undo log).
const root = mkdtempSync(join(tmpdir(), 'wiser-organize-'))
const downloads = join(root, 'Downloads')
vi.mock('electron', () => ({ app: { getPath: (name: string) => (name === 'userData' ? join(root, 'userData') : downloads) } }))

const { FolderOrganizer } = await import('./folderOrganizer')

const HOUR_AGO = Date.now() / 1000 - 3600
const file = (name: string, { recent = false } = {}): void => {
  writeFileSync(join(downloads, name), name)
  if (!recent) utimesSync(join(downloads, name), HOUR_AGO, HOUR_AGO)
}
const looseFiles = (): string[] => readdirSync(downloads, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name).sort()

let organizer: InstanceType<typeof FolderOrganizer>
beforeEach(() => {
  mkdirSync(downloads, { recursive: true })
  mkdirSync(join(root, 'userData'), { recursive: true })
  organizer = new FolderOrganizer(() => {})
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('FolderOrganizer', () => {
  it('sorts files into folders by kind, screenshots before other images', async () => {
    for (const name of ['Screenshot 2026-10-01.png', 'cat.png', 'invoice.pdf', 'budget.xlsx', 'song.mp3', 'setup.dmg']) file(name)
    const plan = await organizer.plan('downloads')
    const groups = Object.fromEntries(plan.groups.map((group) => [group.name, group.examples]))
    expect(groups).toEqual({
      Screenshots: ['Screenshot 2026-10-01.png'],
      Images: ['cat.png'],
      PDFs: ['invoice.pdf'],
      Spreadsheets: ['budget.xlsx'],
      Audio: ['song.mp3'],
      Installers: ['setup.dmg']
    })
    expect(plan.fileCount).toBe(6)
  })

  it('moves nothing while planning', async () => {
    file('invoice.pdf')
    await organizer.plan('downloads')
    expect(looseFiles()).toEqual(['invoice.pdf'])
  })

  it('leaves folders, hidden files, unknown kinds, partial and fresh downloads alone', async () => {
    mkdirSync(join(downloads, 'Projects'))
    file('.DS_Store')
    file('mystery.xyz')
    file('movie.mp4.crdownload')
    file('just-saved.pdf', { recent: true })
    file('invoice.pdf')
    const plan = await organizer.plan('downloads')
    expect(plan.fileCount).toBe(1)
    expect(plan.groups.map((group) => group.name)).toEqual(['PDFs'])
  })

  it('applies the plan, never overwriting a file already there', async () => {
    file('invoice.pdf')
    mkdirSync(join(downloads, 'PDFs'))
    writeFileSync(join(downloads, 'PDFs', 'invoice.pdf'), 'older invoice')
    const plan = await organizer.plan('downloads')
    expect(await organizer.apply(plan.id)).toEqual({ moved: 1, skipped: 0 })
    expect(readdirSync(join(downloads, 'PDFs')).sort()).toEqual(['invoice (2).pdf', 'invoice.pdf'])
    expect(looseFiles()).toEqual([])
  })

  it('skips a file that is gone since the plan', async () => {
    file('invoice.pdf')
    file('cat.png')
    const plan = await organizer.plan('downloads')
    rmSync(join(downloads, 'cat.png'))
    expect(await organizer.apply(plan.id)).toEqual({ moved: 1, skipped: 1 })
  })

  it('undoes the tidy and removes the folders it made', async () => {
    for (const name of ['invoice.pdf', 'cat.png', 'song.mp3']) file(name)
    const plan = await organizer.plan('downloads')
    await organizer.apply(plan.id)
    expect(await organizer.undo(plan.id)).toEqual({ restored: 3 })
    expect(looseFiles()).toEqual(['cat.png', 'invoice.pdf', 'song.mp3'])
    expect(existsSync(join(downloads, 'PDFs'))).toBe(false)
  })

  it('undo keeps a file that was put back in its old place in the meantime', async () => {
    file('invoice.pdf')
    const plan = await organizer.plan('downloads')
    await organizer.apply(plan.id)
    writeFileSync(join(downloads, 'invoice.pdf'), 'a new download')
    expect(await organizer.undo(plan.id)).toEqual({ restored: 0 })
    expect(readdirSync(join(downloads, 'PDFs'))).toEqual(['invoice.pdf'])
  })

  it('only undoes the most recent tidy', async () => {
    file('invoice.pdf')
    const first = await organizer.plan('downloads')
    await organizer.apply(first.id)
    file('cat.png')
    const second = await organizer.plan('downloads')
    await organizer.apply(second.id)
    await expect(organizer.undo(first.id)).rejects.toThrow('only the most recent tidy')
  })

  it('a plan can be applied only once', async () => {
    file('invoice.pdf')
    const plan = await organizer.plan('downloads')
    await organizer.apply(plan.id)
    await expect(organizer.apply(plan.id)).rejects.toThrow('that plan is gone')
  })
})
