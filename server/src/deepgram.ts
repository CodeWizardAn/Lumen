/**
 * Deepgram Nova-3: speech to text that holds up in a noisy room and at a distance from the microphone,
 * where Whisper starts writing plausible words it never heard. It also takes the speaker's own words as
 * key terms, a list long enough to matter (Whisper's prompt only ever helped with one or two).
 */
import type { Heard } from './directQuestions'
import type { SpeechSetup } from './languages'
import { SENTENCE_TIMEOUT_MS, SentenceSpeaker, type SpeechEventBody } from './elevenLabsSpeech'

const DEEPGRAM_URL = 'https://api.deepgram.com/v1/listen'
const DEEPGRAM_MODEL = 'nova-3'
/** Key terms share a budget of about 500 tokens; past this many, the list is cut rather than refused. */
const MAX_KEY_TERMS = 100

interface DeepgramResponse {
  results?: { channels?: Array<{ alternatives?: Array<{ transcript?: string; confidence?: number; languages?: string[] }>; detected_language?: string }> }
}

/** The request for this speaker: their one language when they speak only one, otherwise every language at once. */
export function deepgramUrl(setup: SpeechSetup): string {
  const params = new URLSearchParams({
    model: DEEPGRAM_MODEL,
    smart_format: 'true',
    punctuate: 'true',
    // Someone who speaks more than one language (English and Hindi, mixed mid-sentence) is heard in all of them.
    language: setup.language ?? 'multi'
  })
  for (const term of (setup.keyTerms ?? []).slice(0, MAX_KEY_TERMS)) params.append('keyterm', term)
  return `${DEEPGRAM_URL}?${params}`
}

/**
 * The live stream for a question held on the key: the same model, languages and key terms as a recording sent
 * after, told it gets raw 16 kHz mono PCM from the app. Only finished stretches of speech are needed back.
 */
export function deepgramListenUrl(setup: SpeechSetup): string {
  const url = new URL(deepgramUrl(setup))
  url.protocol = 'wss:'
  url.searchParams.set('encoding', 'linear16')
  url.searchParams.set('sample_rate', '16000')
  url.searchParams.set('channels', '1')
  url.searchParams.set('interim_results', 'false')
  return url.toString()
}

/**
 * Live dictation: words come back while they're still being said (interim results), and a pause of this long
 * ends a phrase, which hands-free then types. ElevenLabs' live engine used 0.6 s; this is about the same.
 */
const DICTATION_PAUSE_ENDS_PHRASE_MS = 500

export function deepgramDictationUrl(setup: SpeechSetup): string {
  const url = new URL(deepgramListenUrl(setup))
  url.searchParams.set('interim_results', 'true')
  url.searchParams.set('endpointing', String(DICTATION_PAUSE_ENDS_PHRASE_MS))
  return url.toString()
}

/** How long a minted token may take to be used: it only has to open the stream, which happens at the key press. */
const LISTEN_TOKEN_TTL_SECONDS = 30

/**
 * A short-lived token the app opens one stream with, so the key itself never leaves the server; null on failure.
 * `ttlSeconds`: how long it may wait to be used (dictation keeps one ready ahead of the key press, see DictationTokens).
 */
export async function mintListenToken(apiKey: string, ttlSeconds = LISTEN_TOKEN_TTL_SECONDS): Promise<string | null> {
  const response = await fetch('https://api.deepgram.com/v1/auth/grant', {
    method: 'POST',
    headers: { authorization: `Token ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ttl_seconds: ttlSeconds }),
    signal: AbortSignal.timeout(3_000)
  }).catch((error: unknown) => {
    console.error('listen: Deepgram token request unreachable', error instanceof Error ? error.message : error)
    return null
  })
  if (!response?.ok) {
    // A key below Member permission is refused here (403): the app then uploads questions as before.
    if (response) console.error(`listen: Deepgram token refused: ${response.status} ${(await response.text()).slice(0, 200)}`)
    return null
  }
  const body = (await response.json().catch(() => null)) as { access_token?: string } | null
  return body?.access_token ?? null
}

/** A question the app's live stream heard, in the shape the rest of the server reads (see transcribeWithDeepgram). */
export function heardFromStream(stream: { text: string; language: string | null; confidence: number | null }, setup: SpeechSetup): Heard {
  return {
    text: stream.text.replace(/\s+/g, ' ').trim(),
    language: languageName(stream.language ?? setup.language),
    confidence: stream.confidence !== null && stream.confidence > 0 ? Math.log(stream.confidence) : null
  }
}

/** Deepgram's language code as Whisper names it ("hi" → "hindi"), which is what the rest of the app reads. */
function languageName(code: string | undefined): string | null {
  if (!code) return null
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code.split('-')[0]!)?.toLowerCase() ?? null
  } catch {
    return null
  }
}

/** What was said; '' for silence, null if Deepgram could not be reached or refused. */
export async function transcribeWithDeepgram(audio: ArrayBuffer, audioType: string, apiKey: string, setup: SpeechSetup): Promise<Heard | null> {
  const startedAt = Date.now()
  const response = await fetch(deepgramUrl(setup), {
    method: 'POST',
    headers: { authorization: `Token ${apiKey}`, 'content-type': audioType || 'audio/webm' },
    body: audio
  }).catch((error: unknown) => {
    console.error('direct: Deepgram unreachable', error)
    return null
  })
  if (!response?.ok) {
    if (response) console.error(`direct: Deepgram failed: ${response.status} ${(await response.text()).slice(0, 200)}`)
    return null
  }
  const body = (await response.json().catch(() => null)) as DeepgramResponse | null
  const channel = body?.results?.channels?.[0]
  const best = channel?.alternatives?.[0]
  if (!best) return null
  const confidence = typeof best.confidence === 'number' ? best.confidence : null
  console.log(`direct: speech-to-text (Deepgram) took ${Date.now() - startedAt} ms (${audio.byteLength} bytes, confidence ${confidence?.toFixed(2) ?? '-'}, ${Math.min(setup.keyTerms?.length ?? 0, MAX_KEY_TERMS)} key terms)`)
  return {
    text: (best.transcript ?? '').replace(/\s+/g, ' ').trim(),
    language: languageName(best.languages?.[0] ?? channel?.detected_language ?? setup.language),
    // On Whisper's scale (a log-probability), which is what "did we catch it" is judged on: Deepgram says how
    // likely the words are, 0 to 1, and its log is the same measure (0.37, a coin-flip-ish guess, is -1).
    confidence: confidence !== null && confidence > 0 ? Math.log(confidence) : null
  }
}

/** The rate Deepgram's voices are made at (https://developers.deepgram.com/docs/tts-media-output-settings). */
const DEEPGRAM_SAMPLE_RATE = 24_000
const DEEPGRAM_SPEAK_URL = 'https://api.deepgram.com/v1/speak'
/** Flux voices ("flux-nikhil-hi") are served on the newer endpoint; the same request otherwise. */
const DEEPGRAM_FLUX_SPEAK_URL = 'https://api.deepgram.com/v2/speak'

export function speakUrlFor(voiceModel: string): string {
  return voiceModel.startsWith('flux-') ? DEEPGRAM_FLUX_SPEAK_URL : DEEPGRAM_SPEAK_URL
}

/** Deepgram (Aura or Flux) voices an answer, one sentence per request (about a quarter second to the first sound). */
export class DeepgramSpeaker extends SentenceSpeaker {
  constructor(
    private readonly apiKey: string,
    /** The model, which names the voice: an Aura one ("aura-2-orion-en") or a Flux one ("flux-nikhil-hi"). */
    private readonly voiceModel: string,
    publish: (event: SpeechEventBody) => Promise<void>
  ) {
    super(publish)
  }

  /** Deepgram's best: uncompressed 16-bit audio at the voices' own 24 kHz (its MP3 is 22 kHz at 48 kbps at most). */
  protected override readonly streamFormat = `pcm_s16le_${DEEPGRAM_SAMPLE_RATE}`
  protected override get voiceName(): string {
    return `deepgram ${this.voiceModel}`
  }

  protected async synthesize(sentence: string): Promise<ReadableStream<Uint8Array> | null> {
    const startedAt = Date.now()
    try {
      const params = new URLSearchParams({ model: this.voiceModel, encoding: 'linear16', container: 'none', sample_rate: String(DEEPGRAM_SAMPLE_RATE) })
      const response = await fetch(`${speakUrlFor(this.voiceModel)}?${params}`, {
        method: 'POST',
        headers: { authorization: `Token ${this.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ text: sentence }),
        signal: AbortSignal.any([this.abortController.signal, AbortSignal.timeout(SENTENCE_TIMEOUT_MS)])
      })
      if (!response.ok || !response.body) {
        console.error(`voice: Deepgram failed (${this.voiceModel}): ${response.status} ${(await response.text()).slice(0, 200)}`)
        return null
      }
      // Aura sends the sound as it makes it: handed on as it comes, the first of it plays in a few hundred
      // milliseconds rather than after the whole sentence is made.
      const firstSoundAfter = Date.now() - startedAt
      return response.body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          flush: () => console.log(`voice: Deepgram sentence of ${sentence.length} characters, first sound in ${firstSoundAfter} ms, all of it in ${Date.now() - startedAt} ms`)
        })
      )
    } catch (error) {
      if (!this.abortController.signal.aborted) console.error('voice: Deepgram unreachable', error)
      return null
    }
  }
}
