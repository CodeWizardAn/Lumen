import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildFallbackThread, inferScrapCategory, matchesScrapSearch } from '../shared/scraps'
import { ScrapStore } from './scrapStore'

let folder = ''
let time = 0
let ids = 0

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'wiser-scraps-'))
  time = Date.UTC(2026, 10, 12, 9, 0, 0)
  ids = 0
})

afterEach(() => rmSync(folder, { recursive: true, force: true }))

const openStore = (maxScraps = 10): ScrapStore =>
  new ScrapStore({
    filePath: join(folder, 'scraps.json'),
    now: () => time,
    newId: () => `scrap-${++ids}`,
    maxScraps
  })

describe('ScrapStore', () => {
  it('saves, hydrates visual crops, and cleans up image files on remove', () => {
    const store = openStore()
    const saved = store.add({
      category: 'inspo',
      title: 'Indigo jacket pattern',
      note: 'Love the indigo sashiko pattern on this jacket for winter.',
      sourceApp: 'Safari',
      image: { bytes: new Uint8Array([1, 2, 3, 4]), mediaType: 'image/webp' }
    })

    expect(saved).not.toBeNull()
    expect(saved!.imageFile).toBe('scrap-1.webp')
    expect(saved!.imageDataUrl).toMatch(/^data:image\/webp;base64,/)
    expect(existsSync(join(folder, 'scraps', 'scrap-1.webp'))).toBe(true)

    const summaries = store.summaries()
    expect(summaries).toEqual([
      {
        id: 'scrap-1',
        at: time,
        category: 'inspo',
        title: 'Indigo jacket pattern',
        note: 'Love the indigo sashiko pattern on this jacket for winter.',
        hasImage: true
      }
    ])

    expect(store.remove('scrap-1')).toBe(true)
    expect(existsSync(join(folder, 'scraps', 'scrap-1.webp'))).toBe(false)
    expect(store.list()).toEqual([])
  })

  it('enforces maxScraps by pruning the oldest scrap and its thumbnail', () => {
    const store = openStore(2)
    store.add({ category: 'idea', title: 'First', note: 'Oldest note', image: { bytes: new Uint8Array([9]), mediaType: 'image/webp' } })
    time += 1_000
    store.add({ category: 'idea', title: 'Second', note: 'Middle note' })
    time += 1_000
    store.add({ category: 'fix', title: 'Third', note: 'Newest note' })

    expect(store.list().map((item) => item.title)).toEqual(['Third', 'Second'])
    expect(existsSync(join(folder, 'scraps', 'scrap-1.webp'))).toBe(false)
  })
})

describe('shared scrap helpers', () => {
  it('infers categories naturally for quick drops and supports multi-word search', () => {
    expect(inferScrapCategory('Remember to email Rahul tomorrow')).toBe('to-do')
    expect(inferScrapCategory('Great essay https://example.com/post to read later')).toBe('to-read')
    expect(inferScrapCategory('Vite CSP error in dashboard build')).toBe('fix')
    expect(inferScrapCategory('Warm vermilion color inspo for landing page')).toBe('inspo')

    const item = { title: 'Tool library', note: 'Apartment drill sharing app', category: 'idea' as const, sourceApp: 'Notes' }
    expect(matchesScrapSearch(item, 'drill ideas')).toBe(true)
    expect(matchesScrapSearch(item, 'drill figma')).toBe(false)
  })

  it('builds a coherent local fallback Morning Thread when scraps exist', () => {
    expect(buildFallbackThread([], time)).toBeNull()
    const thread = buildFallbackThread(
      [
        { id: '2', at: time, category: 'inspo', title: 'Warm serif hero', note: 'Cream paper background' },
        { id: '1', at: time - 1_000, category: 'idea', title: 'Tool library', note: 'Apartment drill lending' }
      ],
      time
    )
    expect(thread).not.toBeNull()
    expect(thread!.scrapIds).toEqual(['2', '1'])
    expect(thread!.prompt).toContain('Warm serif hero')
  })

  it('keeps the page a scrap came from, and the server only hears its site', () => {
    const store = openStore()
    const saved = store.add({ category: 'inspo', title: 'Indigo jacket', note: 'Boxy, patch pockets', url: 'https://www.uniqlo.com/in/en/products/E471765-000?session_id=abc' })
    expect(saved!.url).toBe('https://www.uniqlo.com/in/en/products/E471765-000')
    expect(store.summaries()[0]!.note).toBe('Boxy, patch pockets (from uniqlo.com)')
    expect(JSON.stringify(store.summaries())).not.toContain('E471765')
    expect(openStore().get(saved!.id)?.url).toBe('https://www.uniqlo.com/in/en/products/E471765-000')
  })

  it('drops a link that is not a web page', () => {
    const store = openStore()
    expect(store.add({ note: 'Tax return', url: 'file:///Users/someone/taxes.pdf' })!.url).toBeUndefined()
  })

  it('keeps what they said word for word beside the take, and recall can find it by their words', () => {
    const store = openStore()
    const said = "okay save this, the bit about pricing, honestly I think they're underpricing by half"
    const saved = store.add({ category: 'idea', title: 'Underpriced', note: 'You think the article’s product is priced at half what it could be.', said })
    expect(saved!.said).toBe(said)
    expect(openStore().get(saved!.id)?.said).toBe(said)
    expect(store.summaries()[0]!.note).toContain('They said: "okay save this, the bit about pricing')
    expect(matchesScrapSearch(saved!, 'underpricing')).toBe(true)
  })

  it('masks a secret they happened to say', () => {
    const store = openStore()
    expect(store.add({ note: 'Key', said: 'save my key ghp_abcdefghijklmnopqrstuvwxyz0123456789' })!.said).not.toContain('ghp_abcdefghij')
  })

  it('keeps their voice beside the scrap, plays it back, and deletes it with the scrap', () => {
    const store = openStore()
    const saved = store.add({ note: 'Onboarding thought', said: 'nobody cares about toggles', audio: { bytes: new Uint8Array([26, 69, 223, 163]), mediaType: 'audio/webm;codecs=opus', durationMs: 14_200 } })
    expect(saved!.audioFile).toBe('scrap-1.voice.webm')
    expect(saved!.audioMs).toBe(14_200)
    expect(store.audioDataUrl(saved!.id)).toBe('data:audio/webm;base64,GkXfow==')
    expect(openStore().get(saved!.id)?.audioMs).toBe(14_200)
    const file = join(folder, 'scraps', 'scrap-1.voice.webm')
    expect(existsSync(file)).toBe(true)
    store.remove(saved!.id)
    expect(existsSync(file)).toBe(false)
  })

  it('sends only the newest few with a question, and keeps every one in the index', () => {
    const store = openStore(30)
    for (let index = 1; index <= 20; index++) {
      time += 1_000
      store.add({ title: `Save ${index}`, note: `Note ${index} `.repeat(40) })
    }
    expect(store.summaries()).toHaveLength(12)
    expect(store.count()).toBe(20)
    const lines = store.index()
    expect(lines).toHaveLength(20)
    expect(lines.at(-1)!.title).toBe('Save 1')
    expect(lines.every((line) => line.note.length <= 160)).toBe(true)
  })
})
