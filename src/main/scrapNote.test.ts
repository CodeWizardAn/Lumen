import { describe, expect, it } from 'vitest'
import { isVaultFolderAllowed, scrapNote, scrapNoteFileName } from './scrapNote'
import type { ScrapItem } from '../shared/scraps'

const scrap: ScrapItem = {
  id: 'a1b2c3d4-e5f6-7890',
  at: new Date(2026, 10, 12, 9, 30).getTime(),
  category: 'idea',
  title: 'Onboarding is too slow',
  said: 'nobody cares about toggles\nthey want the magic in ten seconds',
  note: 'You felt the essay proves people want one quick win, not settings.',
  sourceApp: 'Safari',
  url: 'https://example.com/onboarding?a=1',
  imageFile: 'a b.webp',
  audioFile: 'a.voice.webm',
  audioMs: 14_200
}

describe('a scrap as a note', () => {
  it('has a header a notes app understands, their words quoted, the take, and links to its media', () => {
    const note = scrapNote(scrap)
    expect(note.startsWith('---\ntitle: "Onboarding is too slow"\ntype: Idea\nsaved: ')).toBe(true)
    expect(note).toContain('source: "Safari"')
    expect(note).toContain('url: "https://example.com/onboarding?a=1"')
    expect(note).toContain('tags: [wiser, idea]')
    expect(note).toContain('wiser_id: "a1b2c3d4-e5f6-7890"')
    expect(note).toContain('# Onboarding is too slow')
    expect(note).toContain('> nobody cares about toggles\n> they want the magic in ten seconds')
    expect(note).toContain('You felt the essay proves people want one quick win, not settings.')
    expect(note).toContain('![Onboarding is too slow](media/a%20b.webp)')
    expect(note).toContain('[Your voice (14 s)](media/a.voice.webm)')
  })

  it('escapes what would break the header, and leaves out what it does not have', () => {
    const note = scrapNote({ ...scrap, title: 'He said "wait" \\ then\nleft', said: undefined, sourceApp: undefined, url: undefined, imageFile: undefined, audioFile: undefined })
    expect(note).toContain('title: "He said \\"wait\\" \\\\ then left"')
    expect(note).not.toContain('source:')
    expect(note).not.toContain('url:')
    expect(note).not.toContain('media/')
  })

  it('does not repeat their words when they are the take', () => {
    const note = scrapNote({ ...scrap, said: scrap.note })
    expect(note.match(/You felt the essay/g)).toHaveLength(1)
  })
})

describe('the note file name', () => {
  it('is dated, readable and carries the start of the id', () => {
    expect(scrapNoteFileName(scrap)).toBe('2026-11-12 Onboarding is too slow (a1b2c3d4).md')
  })

  it('never holds a character a file system refuses, or ends in a dot', () => {
    const name = scrapNoteFileName({ ...scrap, title: 'What is this? a/b: "c" <d> | e...' })
    expect(name).toBe('2026-11-12 What is this a b c d e (a1b2c3d4).md')
    expect(scrapNoteFileName({ ...scrap, title: '???' })).toBe('2026-11-12 Scrap (a1b2c3d4).md')
    expect(scrapNoteFileName({ ...scrap, title: 'x'.repeat(200) }).length).toBeLessThan(100)
  })
})

describe('where a vault folder may be', () => {
  it('allows the home folder, anything inside it, and an external drive', () => {
    expect(isVaultFolderAllowed('/Users/sam/Documents/Notes', '/Users/sam', 'darwin')).toBe(true)
    expect(isVaultFolderAllowed('/Users/sam', '/Users/sam', 'darwin')).toBe(true)
    expect(isVaultFolderAllowed('/Volumes/Backup/Notes', '/Users/sam', 'darwin')).toBe(true)
    expect(isVaultFolderAllowed('D:\\Notes', 'C:\\Users\\sam', 'win32')).toBe(true)
  })

  it('refuses the root of a disk, system folders, another user, and a relative path', () => {
    expect(isVaultFolderAllowed('/', '/Users/sam', 'darwin')).toBe(false)
    expect(isVaultFolderAllowed('/Volumes', '/Users/sam', 'darwin')).toBe(false)
    expect(isVaultFolderAllowed('/System/Library', '/Users/sam', 'darwin')).toBe(false)
    expect(isVaultFolderAllowed('/Users/other/Notes', '/Users/sam', 'darwin')).toBe(false)
    expect(isVaultFolderAllowed('/Users/sam/../other', '/Users/sam', 'darwin')).toBe(false)
    expect(isVaultFolderAllowed('notes', '/Users/sam', 'darwin')).toBe(false)
  })
})
