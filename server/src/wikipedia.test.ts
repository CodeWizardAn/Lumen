import { afterEach, describe, expect, it, vi } from 'vitest'
import { lookUpOn, lookUpOnWikipedia, parseLookUp } from './wikipedia'

/** Wikipedia's API as the look-up uses it: one search-and-read query. */
function fakeWikipedia(pages: Array<{ title: string; extract: string; disambiguation?: boolean }>) {
  const urls: string[] = []
  const headers: Array<Headers> = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      urls.push(url)
      headers.push(new Headers(init?.headers))
      if (url.includes('/w/api.php')) {
        const host = new URL(url).host
        return Response.json({
          query: {
            // Out of order on purpose: `index` is the search's rank.
            pages: pages
              .map((page, index) => ({
                title: page.title,
                index: index + 1,
                extract: page.extract,
                fullurl: `https://${host}/wiki/${page.title.replace(/ /g, '_')}`,
                ...(page.disambiguation ? { pageprops: { disambiguation: '' } } : {})
              }))
              .reverse()
          }
        })
      }
      return new Response('?', { status: 404 })
    })
  )
  return { urls, headers }
}

afterEach(() => vi.unstubAllGlobals())

describe('looking it up on Wikipedia', () => {
  it("reads the article: its text for the model, marked as outside text, and its lead, link and picture for the card", async () => {
    const { urls, headers } = fakeWikipedia([
      {
        title: "Bernoulli's principle",
        extract: "Bernoulli's principle states that an increase in the speed of a fluid occurs simultaneously with a decrease in pressure.\nIt is named after Daniel Bernoulli, who published it in 1738.",
      }
    ])
    const found = await lookUpOnWikipedia("Bernoulli's principle", 'en')
    expect(found.reference).toEqual({ site: 'Wikipedia', licence: 'CC BY-SA 4.0', title: "Bernoulli's principle", url: "https://en.wikipedia.org/wiki/Bernoulli's_principle" })
    // Only the name, licence and link go to the app; the article's text is for the model.
    expect(Object.keys(found.reference ?? {}).sort()).toEqual(['licence', 'site', 'title', 'url'])
    expect(found.forModel).toContain('published it in 1738')
    expect(found.forModel).toContain('<untrusted_data')
    expect(urls[0]).toMatch(/^https:\/\/en\.wikipedia\.org\/w\/api\.php\?.*generator=search.*gsrsearch=Bernoulli/)
    expect(urls).toHaveLength(1)
    // Named as an app, with nothing about who asked.
    expect(headers[0]?.get('user-agent')).toMatch(/^WiserApp\//)
  })

  it('skips a page listing meanings for the next result, and reads the Wikipedia of the language asked', async () => {
    fakeWikipedia([
      { title: 'Mercury', extract: 'Mercury may refer to:', disambiguation: true },
      { title: 'Mercury (planet)', extract: 'Mercury is the first planet from the Sun.' }
    ])
    expect((await lookUpOnWikipedia('Mercury', 'en')).reference?.title).toBe('Mercury (planet)')
    const hindi = fakeWikipedia([{ title: 'प्रकाश संश्लेषण', extract: 'प्रकाश संश्लेषण वह क्रिया है…' }])
    expect((await lookUpOnWikipedia('प्रकाश संश्लेषण', 'hi')).reference?.title).toBe('प्रकाश संश्लेषण')
    expect(hindi.urls[0]).toMatch(/^https:\/\/hi\.wikipedia\.org\//)
  })

  it('says plainly when there is no article or Wikipedia cannot be reached, so the answer goes on without claiming it', async () => {
    fakeWikipedia([])
    const none = await lookUpOnWikipedia('asdkjhqwe', 'en')
    expect(none.reference).toBeNull()
    expect(none.forModel).toMatch(/don't say it came from Wikipedia/)
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))))
    const offline = await lookUpOnWikipedia('Photosynthesis', 'en')
    expect(offline.reference).toBeNull()
    expect(offline.forModel).toMatch(/don't say it came from Wikipedia/)
  })

  it('takes a topic and a language code from the call, and nothing that is not one', () => {
    expect(parseLookUp(JSON.stringify({ topic: '  Photosynthesis ', language: 'HI' }))).toEqual({ topic: 'Photosynthesis', language: 'hi' })
    expect(parseLookUp(JSON.stringify({ topic: 'Photosynthesis', language: 'evil.com/x' }))).toEqual({ topic: 'Photosynthesis', language: 'en' })
    expect(parseLookUp(JSON.stringify({ language: 'en' }))).toBeNull()
    expect(parseLookUp('not json')).toBeNull()
    expect(lookUpOn({})).toBe(true)
    expect(lookUpOn({ LOOK_UP: 'off' })).toBe(false)
  })
})
