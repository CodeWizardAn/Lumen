import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ dialog: {}, shell: {} }))
const { scrapsAsMarkdown } = await import('./scrapExport')

describe('the exported scrapbook', () => {
  it('reads as plain Markdown: their words quoted, the take, the source, and links to the picture and recording', () => {
    const markdown = scrapsAsMarkdown(
      [
        {
          id: 'a',
          at: Date.UTC(2026, 10, 12, 9, 30),
          category: 'idea',
          title: 'Onboarding is too slow',
          said: 'nobody cares about toggles\nthey want the magic in ten seconds',
          note: 'You felt the essay proves people want one quick win, not settings.',
          sourceApp: 'Safari',
          url: 'https://example.com/onboarding',
          imageFile: 'a.webp',
          audioFile: 'a.voice.webm',
          audioMs: 14_200
        }
      ],
      new Date(Date.UTC(2026, 10, 13))
    )
    expect(markdown).toContain('## Onboarding is too slow')
    expect(markdown).toContain('Idea · 2026-11-12 09:30 · Safari · https://example.com/onboarding')
    expect(markdown).toContain('> nobody cares about toggles\n> they want the magic in ten seconds')
    expect(markdown).toContain('You felt the essay proves people want one quick win, not settings.')
    expect(markdown).toContain('![Onboarding is too slow](media/a.webp)')
    expect(markdown).toContain('[Your voice (14 s)](media/a.voice.webm)')
  })
})
