import { afterEach, describe, expect, it, vi } from 'vitest'
import { tidyDictation, transcribeDictation, type DictationEnv } from './dictation'

const counter = { tryConsume: async () => ({ allowed: true, used: 1, retryAfterSeconds: 0 }) }
const env = {
  GROQ_API_KEY: 'groq-test-key',
  VISION_BASE_URL: 'https://gemini.example/v1beta/openai',
  VISION_API_KEY: 'gemini-test-key',
  DICTATION_CLEANUP_MODEL: 'groq:test-model,gemini-test',
  DICTATION_PHRASES_PER_DEVICE_PER_HOUR: '900',
  DICTATION_PHRASES_PER_NETWORK_PER_HOUR: '2000',
  DICTATION_PHRASES_PER_DAY: '20000',
  USAGE: { idFromName: (name: string) => name, get: () => counter }
} as unknown as DictationEnv
const executionContext = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext

function tidyRequest(body: unknown): Request {
  return new Request('https://wiser.example/v1/devices/abc/dictate/tidy', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) })
}

function modelReplies(content: string) {
  return vi.fn(async () => Response.json({ choices: [{ message: { content } }] }))
}

afterEach(() => vi.unstubAllGlobals())

describe('tidyDictation', () => {
  it('returns the words with the spoken correction applied', async () => {
    const fetchSpy = modelReplies('Send the deck to Sarah by Friday.')
    vi.stubGlobal('fetch', fetchSpy)
    const response = await tidyDictation(tidyRequest({ text: 'Send the deck to Sarah by Thursday, wait no, Friday.' }), env, executionContext, 'abc')
    expect(await response.json()).toEqual({ text: 'Send the deck to Sarah by Friday.' })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('shapes the words for the place they go, told by the app and window, and keeps them as they were said', async () => {
    const sentPrompt = async (context: unknown): Promise<string> => {
      const fetchSpy = modelReplies('git status')
      vi.stubGlobal('fetch', fetchSpy)
      await tidyDictation(tidyRequest({ text: 'git status', mode: 'dictation', ...(context ? { context } : {}) }), env, executionContext, 'abc')
      const sent = JSON.parse(String(((fetchSpy.mock.calls[0] as unknown[])[1] as { body: string }).body)) as { messages: Array<{ content: string }> }
      return sent.messages.map((message) => message.content).join('\n')
    }
    const inTerminal = await sentPrompt({ frontApp: 'Terminal', windowTitle: 'wisey — zsh' })
    expect(inTerminal).toContain('Active application: Terminal')
    expect(inTerminal).toContain('what kind of place this is')
    expect(inTerminal).toContain('Never add, drop or swap words')
    // Nothing known about where it goes: the default cleanup, with no guessing at a place.
    expect(await sentPrompt(null)).not.toContain('what kind of place this is')
  })

  it('only ever asks Groq: dictated words never go to the Gemini fallback', async () => {
    const fetchSpy = vi.fn(async () => new Response('down', { status: 503 }))
    vi.stubGlobal('fetch', fetchSpy)
    const response = await tidyDictation(tidyRequest({ text: 'Send the deck to Sarah by Thursday, wait no, Friday.' }), env, executionContext, 'abc')
    // Groq failed, so the words come back as they were heard.
    expect(await response.json()).toEqual({ text: 'Send the deck to Sarah by Thursday, wait no, Friday.' })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(String((fetchSpy.mock.calls[0] as unknown[])[0])).toContain('groq.com')
  })

  it('returns the words as heard when the model writes something of its own', async () => {
    vi.stubGlobal('fetch', modelReplies('Here is a long answer of my own. '.repeat(20)))
    const heard = 'Send the deck to Sarah by Thursday, wait no, Friday.'
    expect(await (await tidyDictation(tidyRequest({ text: heard }), env, executionContext, 'abc')).json()).toEqual({ text: heard })
  })

  it('writes Hindi as English only when asked, with the English prompt, even for two words', async () => {
    const fetchSpy = modelReplies("I'll send it tomorrow.")
    vi.stubGlobal('fetch', fetchSpy)
    const response = await tidyDictation(tidyRequest({ text: 'kal bhejunga', mode: 'english' }), env, executionContext, 'abc')
    expect(await response.json()).toEqual({ text: "I'll send it tomorrow." })
    const sent = JSON.parse(String(((fetchSpy.mock.calls[0] as unknown[])[1] as { body: string }).body)) as { messages: Array<{ content: string }> }
    expect(sent.messages[0]?.content).toContain('Write the whole transcript in natural English')
    expect(sent.messages[0]?.content).not.toContain('never translate')
  })

  it('leaves a short phrase alone when it is only being tidied, and keeps Hinglish as Hinglish', async () => {
    const fetchSpy = modelReplies('should not be used')
    vi.stubGlobal('fetch', fetchSpy)
    expect(await (await tidyDictation(tidyRequest({ text: 'kal bhejunga' }), env, executionContext, 'abc')).json()).toEqual({ text: 'kal bhejunga' })
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockClear()
    await tidyDictation(tidyRequest({ text: 'haan bhai main kal tak bhej dunga nahi nahi parso' }), env, executionContext, 'abc')
    const sent = JSON.parse(String(((fetchSpy.mock.calls[0] as unknown[])[1] as { body: string }).body)) as { messages: Array<{ content: string }> }
    expect(sent.messages[0]?.content).toContain('never translate')
  })

  it('refuses nothing to tidy, and far too much', async () => {
    expect((await tidyDictation(tidyRequest({ text: '  ' }), env, executionContext, 'abc')).status).toBe(400)
    expect((await tidyDictation(tidyRequest({ text: 'word '.repeat(2_000) }), env, executionContext, 'abc')).status).toBe(400)
    expect((await tidyDictation(tidyRequest('not json'), env, executionContext, 'abc')).status).toBe(400)
  })
})

/** Groq's speech-to-text answers with each of `heard` in turn; the model that rewrites text answers with `rewritten`. */
function groqHears(heard: Array<{ text: string; language: string }>, rewritten = 'Rewritten.') {
  const asked: FormData[] = []
  let heardSoFar = 0
  const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes('/audio/transcriptions')) {
      asked.push(init?.body as FormData)
      const next = heard[Math.min(heardSoFar, heard.length - 1)]!
      heardSoFar += 1
      return Response.json({ text: next.text, language: next.language, segments: [{ text: next.text, no_speech_prob: 0.01 }] })
    }
    return Response.json({ choices: [{ message: { content: rewritten } }] })
  })
  vi.stubGlobal('fetch', fetchSpy)
  return { asked, fetchSpy }
}

function dictationRequest(headers: Record<string, string> = {}, phrase = true): Request {
  return new Request(`https://wiser.example/v1/devices/abc/dictate${phrase ? '?phrase=1' : ''}`, {
    method: 'POST',
    headers: { 'content-type': 'audio/wav', ...headers },
    body: new Uint8Array([1, 2, 3, 4])
  })
}

const dictate = async (request: Request) => transcribeDictation(request, new URL(request.url), env, executionContext, 'abc')

describe('dictation and the words they added', () => {
  const words = (...list: string[]) => list.map(encodeURIComponent).join(',')

  it('gives Whisper only their own words, then the last phrase', async () => {
    const { asked } = groqHears([{ text: 'Deploy it on Supabase.', language: 'english' }])
    await dictate(dictationRequest({ 'x-wiser-words': words('Supabase', 'Kubernetes'), 'x-previous-text': encodeURIComponent('Okay.') }))
    expect(String(asked[0]!.get('prompt'))).toBe('Names and terms: Supabase, Kubernetes. Okay.')
  })

  it('primes Whisper with nothing written in advance, in any app, when they added no words', async () => {
    // Fixed priming sentences were copied into dictations ("I'll send you the React component") and changed no English word.
    for (const app of ['', 'com.microsoft.VSCode', 'net.whatsapp.WhatsApp', 'com.google.Chrome']) {
      const { asked } = groqHears([{ text: 'Send it.', language: 'english' }])
      await dictate(dictationRequest({ 'x-wiser-words': '', ...(app ? { 'x-wiser-app': app } : {}) }))
      expect(asked[0]!.get('prompt')).toBeNull()
    }
  })

  it('drops the words when Whisper writes them back for a phrase with no speech in it', async () => {
    groqHears([{ text: 'Names and terms: Supabase, Kubernetes.', language: 'english' }])
    const response = await dictate(dictationRequest({ 'x-wiser-words': words('Supabase', 'Kubernetes') }))
    expect(await response.json()).toEqual({ text: '', language: 'en' })
  })

  it('keeps what was said after an echo of the words', async () => {
    groqHears([{ text: 'Names and terms: Supabase, Kubernetes. Deploy it tonight', language: 'english' }])
    const response = await dictate(dictationRequest({ 'x-wiser-words': words('Supabase', 'Kubernetes') }))
    expect(await response.json()).toEqual({ text: 'Deploy it tonight', language: 'en' })
  })

  it('tells the tidy model to write them as given, for a whole recording and for the tidy route', async () => {
    const whole = groqHears([{ text: 'um deploy it on super base wait no kubernetes tonight', language: 'english' }], 'Deploy it on Supabase tonight.')
    await dictate(dictationRequest({ 'x-wiser-words': words('Supabase', 'Kubernetes') }, false))
    const cleanupCall = whole.fetchSpy.mock.calls.find(([url]) => !String(url).includes('/audio/transcriptions'))!
    const sent = JSON.parse(String((cleanupCall[1] as { body: string }).body)) as { messages: Array<{ content: string }> }
    expect(sent.messages[0]?.content).toContain('SPELLINGS')
    expect(sent.messages[0]?.content).toContain('Supabase, Kubernetes')

    const fetchSpy = modelReplies('Deploy it on Supabase by Friday.')
    vi.stubGlobal('fetch', fetchSpy)
    const request = new Request('https://wiser.example/v1/devices/abc/dictate/tidy', {
      method: 'POST',
      headers: { 'x-wiser-words': words('Supabase', 'Aarav Mehta') },
      body: JSON.stringify({ text: 'Deploy it on super base by Thursday, wait no, Friday.' })
    })
    await tidyDictation(request, env, executionContext, 'abc')
    const tidySent = JSON.parse(String(((fetchSpy.mock.calls[0] as unknown[])[1] as { body: string }).body)) as { messages: Array<{ content: string }> }
    expect(tidySent.messages[0]?.content).toContain('Supabase, Aarav Mehta')
  })

  it('adds no spelling rule when they added no words', async () => {
    const fetchSpy = modelReplies('Send the deck to Sarah by Friday.')
    vi.stubGlobal('fetch', fetchSpy)
    await tidyDictation(tidyRequest({ text: 'Send the deck to Sarah by Thursday, wait no, Friday.' }), env, executionContext, 'abc')
    const sent = JSON.parse(String(((fetchSpy.mock.calls[0] as unknown[])[1] as { body: string }).body)) as { messages: Array<{ content: string }> }
    expect(sent.messages[0]?.content).not.toContain('SPELLINGS')
  })
})

describe('transcribeDictation and the languages they chose', () => {
  it('keeps a dictation of just "Thank you", which Whisper did not doubt', async () => {
    groqHears([{ text: 'Thank you.', language: 'english' }])
    const response = await dictate(dictationRequest())
    expect(await response.json()).toEqual({ text: 'Thank you.', language: 'en' })
  })

  it('tells the tidy model the script their Hindi is written in, from the languages they chose', async () => {
    const cleanupSystem = async (languages?: string) => {
      const { fetchSpy } = groqHears([{ text: 'haan main kal tak bhej dunga', language: 'hindi' }], 'Haan, main kal tak bhej dunga.')
      await dictate(dictationRequest(languages ? { 'x-wiser-languages': languages } : {}, false))
      const call = fetchSpy.mock.calls.find(([url]) => !String(url).includes('/audio/transcriptions'))!
      return (JSON.parse(String((call[1] as { body: string }).body)) as { messages: Array<{ content: string }> }).messages[0]!.content
    }
    expect(await cleanupSystem()).toContain('they write Hindi in Roman letters')
    expect(await cleanupSystem('en,hinglish,hi')).toContain('they write Hindi in Roman letters')
    expect(await cleanupSystem('hi,en')).toContain('they write Hindi in Devanagari')
    expect(await cleanupSystem('en,ta')).not.toContain('SCRIPT')
  })

  it('hears with no prompt and no language told to Whisper when they chose nothing', async () => {
    const { asked } = groqHears([{ text: 'Send the report by Friday please.', language: 'english' }])
    const response = await dictate(dictationRequest())
    expect(asked).toHaveLength(1)
    expect(asked[0]!.get('language')).toBeNull()
    expect(asked[0]!.get('prompt')).toBeNull()
    expect(await response.json()).toEqual({ text: 'Send the report by Friday please.', language: 'en' })
  })

  it('tells Whisper the language when they speak one, with no sample sentence to copy', async () => {
    const { asked } = groqHears([{ text: 'இது என்ன', language: 'tamil' }])
    const response = await dictate(dictationRequest({ 'x-wiser-languages': 'ta' }))
    expect(asked[0]!.get('language')).toBe('ta')
    expect(asked[0]!.get('prompt')).toBeNull()
    expect(await response.json()).toEqual({ text: 'இது என்ன', language: 'ta' })
  })

  it('primes Whisper with the end of the last phrase only, never a language sample', async () => {
    const { asked } = groqHears([{ text: 'Hola, qué tal.', language: 'spanish' }])
    await dictate(dictationRequest({ 'x-wiser-languages': 'es', 'x-previous-text': encodeURIComponent('Buenos días.') }))
    expect(String(asked[0]!.get('prompt'))).toBe('Buenos días.')
  })

  it('hears a clip again as their first language when Whisper guesses one they do not speak', async () => {
    const { asked } = groqHears([
      { text: 'Hello, how are you today', language: 'welsh' },
      { text: 'Hello, how are you today.', language: 'english' }
    ])
    const response = await dictate(dictationRequest({ 'x-wiser-languages': 'en,ta' }))
    expect(asked).toHaveLength(2)
    expect(asked[0]!.get('language')).toBeNull()
    expect(asked[1]!.get('language')).toBe('en')
    expect(await response.json()).toEqual({ text: 'Hello, how are you today.', language: 'en' })
  })

  it('does not hear it twice when the guess is one they chose', async () => {
    const { asked } = groqHears([{ text: 'இது என்ன', language: 'tamil' }])
    await dictate(dictationRequest({ 'x-wiser-languages': 'en,ta' }))
    expect(asked).toHaveLength(1)
  })

  it('writes another language as English when they asked, in the same trip', async () => {
    const { fetchSpy } = groqHears([{ text: 'Mañana te envío el informe completo', language: 'spanish' }], "I'll send you the full report tomorrow.")
    const response = await dictate(dictationRequest({ 'x-wiser-languages': 'es', 'x-wiser-write-as': 'english' }))
    expect(await response.json()).toEqual({ text: "I'll send you the full report tomorrow.", language: 'es' })
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('leaves English as it was heard when they asked for English', async () => {
    const { fetchSpy } = groqHears([{ text: 'Send it to Priya by Friday', language: 'english' }])
    const response = await dictate(dictationRequest({ 'x-wiser-languages': 'en,es', 'x-wiser-write-as': 'english' }))
    expect(await response.json()).toEqual({ text: 'Send it to Priya by Friday', language: 'en' })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('keeps the words as spoken when they did not ask for English', async () => {
    const { fetchSpy } = groqHears([{ text: 'Mañana te envío el informe completo', language: 'spanish' }])
    const response = await dictate(dictationRequest({ 'x-wiser-languages': 'es' }))
    expect(await response.json()).toEqual({ text: 'Mañana te envío el informe completo', language: 'es' })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('sends words written as English only to Groq, never to the Gemini fallback', async () => {
    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(String(url))
        if (String(url).includes('/audio/transcriptions')) return Response.json({ text: 'Mañana te envío el informe', language: 'spanish' })
        return new Response('down', { status: 503 })
      })
    )
    const response = await dictate(dictationRequest({ 'x-wiser-languages': 'es', 'x-wiser-write-as': 'english' }))
    // Groq failed, so the words come back as heard.
    expect(await response.json()).toEqual({ text: 'Mañana te envío el informe', language: 'es' })
    expect(urls.some((url) => url.includes('gemini.example'))).toBe(false)
  })
})

describe('Hindi that Whisper writes down as English', () => {
  /**
   * Groq's speech-to-text answers with each of `heard` in turn, each carrying how sure Whisper was of the
   * words (avg_logprob, as the real verbose_json does). Returns the `language` asked for in each request.
   */
  function groqHearsWithConfidence(heard: Array<{ text: string; language: string; confidence: number }>) {
    const askedLanguages: Array<string | null> = []
    let heardSoFar = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (!String(url).includes('/audio/transcriptions')) return Response.json({ choices: [{ message: { content: 'not used' } }] })
        const form = init?.body as FormData
        askedLanguages.push(form.get('language') === null ? null : String(form.get('language')))
        const next = heard[Math.min(heardSoFar, heard.length - 1)]!
        heardSoFar += 1
        return Response.json({
          text: next.text,
          language: next.language,
          segments: [{ text: next.text, no_speech_prob: 0.01, avg_logprob: next.confidence }]
        })
      })
    )
    return askedLanguages
  }

  it('is heard again as Hindi when Whisper was unsure of the English words', async () => {
    // What a mishearing looks like: English words that sound like the Hindi that was said, and a low score.
    const askedLanguages = groqHearsWithConfidence([
      { text: 'Hahn by me call tuck bay dunga', language: 'english', confidence: -0.92 },
      { text: 'haan bhai main kal tak bhej dunga', language: 'hindi', confidence: -0.21 }
    ])
    const heard = (await (await dictate(dictationRequest())).json()) as { text: string; language?: string }
    expect(askedLanguages).toEqual([null, 'hi'])
    expect(heard.text).toBe('haan bhai main kal tak bhej dunga')
    expect(heard.language).toBe('hi')
  })

  it('is left alone when Whisper was sure, so real English and Hinglish are never second-guessed', async () => {
    const askedLanguages = groqHearsWithConfidence([{ text: 'Send the deck by Friday.', language: 'english', confidence: -0.14 }])
    const heard = (await (await dictate(dictationRequest())).json()) as { text: string }
    expect(askedLanguages).toEqual([null])
    expect(heard.text).toBe('Send the deck by Friday.')
  })

  it('keeps the English when hearing it again as Hindi was no surer', async () => {
    const askedLanguages = groqHearsWithConfidence([
      { text: 'Mumble mumble something', language: 'english', confidence: -0.85 },
      { text: 'कुछ नहीं', language: 'hindi', confidence: -0.97 }
    ])
    const heard = (await (await dictate(dictationRequest())).json()) as { text: string }
    expect(askedLanguages).toEqual([null, 'hi'])
    expect(heard.text).toBe('Mumble mumble something')
  })
})
