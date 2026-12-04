import { markUntrusted } from './untrusted'

/**
 * Looking a fact up on Wikipedia before answering (the look_up tool, screenTools.ts), so an answer about the world
 * rests on a source the user can open, not only on what the model remembers.
 *
 * The model asks with a topic and a Wikipedia language. One request to Wikipedia searches for the article and reads its
 * opening section and address. The model answers from that text, and the answer's card ends with a line naming the
 * article as its source, linked to it (no card of its own: the answer is the thing, the source backs it up).
 *
 * - Free, no key. Wikimedia asks API clients to name themselves in the User-Agent; Wiser sends a plain app name and
 *   nothing about the user. The user's Mac never contacts Wikipedia unless they open the link.
 * - Responses are asked to be cached at Cloudflare for a day, so a popular topic is fetched once.
 * - The text is reused under CC BY-SA, which asks for credit: the source line names Wikipedia and the licence.
 * - LOOK_UP = "off" (wrangler.toml) takes the tool away from the model.
 */

export interface LookUpEnv {
  /** "off" turns looking up off; anything else (or unset) leaves it on. */
  LOOK_UP?: string
}

export const lookUpOn = (env: LookUpEnv): boolean => env.LOOK_UP?.trim().toLowerCase() !== 'off'

/** What the app shows at the bottom of the answer's card: whose article, and the link to read it. */
export interface WikipediaReference {
  site: string
  /** The licence its text is reused under, named as the credit it asks for. */
  licence: string
  title: string
  url: string
}

export interface LookUpResult {
  /** For the model: the article's text, marked as outside text, with how to use it; or why there is none. */
  forModel: string
  /** For the source line; null when nothing was found. */
  reference: WikipediaReference | null
}

/** Wikipedia's text licence (its pages' footer); pictures carry their own, on the article they link to. */
const TEXT_LICENCE = 'CC BY-SA 4.0'
const USER_AGENT = 'WiserApp/1.0 (desktop assistant; looks up articles to cite them)'
/** The whole look-up, search to picture: past this, the answer goes on without it. */
const LOOK_UP_TIMEOUT_MS = 4_000
const CACHE_SECONDS = 24 * 60 * 60
/** Of the article, enough for the model to answer from without reading all of it (about 1,000 tokens). */
const MAX_ARTICLE_CHARACTERS = 4_000
/** Articles looked at from the search, for when the first is a disambiguation page. */
const SEARCH_RESULTS = 3
const LANGUAGE_CODE = /^[a-z]{2,3}(-[a-z]{2,4})?$/
const DEFAULT_LANGUAGE = 'en'
const MAX_TOPIC_CHARACTERS = 200

/** One query (formatversion 2): the search's best few articles, each with its opening section, picture and address. */
interface QueryResponse {
  query?: {
    pages?: Array<{
      title?: string
      index?: number
      extract?: string
      fullurl?: string
      pageprops?: { disambiguation?: string }
      missing?: boolean
    }>
  }
}

/** The topic and language from look_up's arguments; null when there is no topic to look up. */
export function parseLookUp(rawArguments: string): { topic: string; language: string } | null {
  try {
    const args = JSON.parse(rawArguments || '{}') as { topic?: unknown; language?: unknown }
    const topic = typeof args.topic === 'string' ? args.topic.replace(/\s+/g, ' ').trim().slice(0, MAX_TOPIC_CHARACTERS) : ''
    if (!topic) return null
    const language = typeof args.language === 'string' && LANGUAGE_CODE.test(args.language.trim().toLowerCase()) ? args.language.trim().toLowerCase() : DEFAULT_LANGUAGE
    return { topic, language }
  } catch {
    return null
  }
}

async function getJson<T>(url: string, signal: AbortSignal): Promise<T | null> {
  const response = await fetch(url, {
    signal,
    headers: { 'user-agent': USER_AGENT, 'api-user-agent': USER_AGENT, accept: 'application/json' },
    cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true }
  }).catch(() => null)
  if (!response?.ok) return null
  return (await response.json().catch(() => null)) as T | null
}

function shorten(text: string, limit: number): string {
  if (text.length <= limit) return text
  const cut = text.slice(0, limit)
  const sentenceEnd = cut.lastIndexOf('. ')
  return sentenceEnd > limit * 0.5 ? cut.slice(0, sentenceEnd + 1) : `${cut.trimEnd()}…`
}

const NOT_FOUND = (topic: string): LookUpResult => ({
  forModel: `Wikipedia has no article that matches "${topic}". Answer from what you know, and don't say it came from Wikipedia.`,
  reference: null
})

/** Finds the article on `topic` and reads it. Never throws: a failed look-up says so, and the answer goes on. */
export async function lookUpOnWikipedia(topic: string, language: string): Promise<LookUpResult> {
  const signal = AbortSignal.timeout(LOOK_UP_TIMEOUT_MS)
  // Search and read in one request: the best few matches, each with its whole opening section (the lead, as plain
  // text), its main picture and its address; then only the picture is fetched.
  const query = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    generator: 'search',
    gsrsearch: topic,
    gsrlimit: String(SEARCH_RESULTS),
    prop: 'extracts|info|pageprops',
    exintro: '1',
    explaintext: '1',
    exlimit: String(SEARCH_RESULTS),
    inprop: 'url',
    ppprop: 'disambiguation',
    redirects: '1'
  })
  try {
    const found = await getJson<QueryResponse>(`https://${language}.wikipedia.org/w/api.php?${query}`, signal)
    const pages = (found?.query?.pages ?? []).filter((page) => !page.missing).sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    // A page listing the meanings of a word says nothing itself: the next match is read instead.
    const page = pages.find((candidate) => candidate.extract?.trim() && candidate.pageprops?.disambiguation === undefined)
    if (!page?.extract || !page.title) return NOT_FOUND(topic)
    const title = page.title
    const url = page.fullurl ?? `https://${language}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`
    // Plain text keeps the gaps where formulas and markup were taken out: spaces closed up, paragraphs kept.
    const articleText = page.extract.replace(/[ \t]+/g, ' ').replace(/ ([,.;:)])/g, '$1').trim()
    return {
      forModel: [
        `From Wikipedia, the article "${title}":`,
        markUntrusted(shorten(articleText, MAX_ARTICLE_CHARACTERS), `the Wikipedia article ${title}`),
        'Answer from this article, in your own words, keeping its facts (names, numbers, dates, formulas) exactly as it gives them.',
        'If it is not about what they asked, or does not cover it, say so in a few words and answer that part from what you know.',
        'Now say your answer out loud: two or three short spoken sentences, always, even when you also show a card or picture. Wiser shows the article as the source under the answer, so never read the link out, and say "Wikipedia" at most once.'
      ].join('\n'),
      reference: { site: 'Wikipedia', licence: TEXT_LICENCE, title, url }
    }
  } catch (error) {
    console.error('look up: Wikipedia failed', error instanceof Error ? error.message : error)
    return { forModel: "Wikipedia couldn't be reached just now. Answer from what you know, and don't say it came from Wikipedia.", reference: null }
  }
}
