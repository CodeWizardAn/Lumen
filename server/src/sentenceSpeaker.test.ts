import { describe, expect, it } from 'vitest'
import { readingAhead, SentenceSpeaker, type SpeechEventBody } from './elevenLabsSpeech'

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const text = (base64: string): string => atob(base64)
const later = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** Each sentence streams as its words, one piece per word, the first sentence slower than the second. */
class StreamingSpeaker extends SentenceSpeaker {
  protected async synthesize(sentence: string): Promise<ReadableStream<Uint8Array>> {
    const words = sentence.split(' ')
    const pace = sentence.startsWith('First') ? 15 : 1
    return new ReadableStream<Uint8Array>({
      async start(controller) {
        for (const word of words) {
          await later(pace)
          controller.enqueue(bytes(word))
        }
        controller.close()
      }
    })
  }
}

describe('an answer voiced as it streams', () => {
  it('sends each sentence whole and in the order it is spoken, even when a later one is made first', async () => {
    const events: SpeechEventBody[] = []
    const speaker = new StreamingSpeaker(async (event) => {
      events.push(event)
    })
    speaker.push('First one here. Then the second. ')
    speaker.finish()
    await speaker.done
    const pieces = events.filter((event) => event.type === 'speech')
    expect(pieces.map((event) => event.index)).toEqual([0, 1])
    expect(pieces.map((event) => text(event.audio))).toEqual(['Firstonehere.', 'Thenthesecond.'])
    expect(events.at(-1)).toEqual({ type: 'speech-end', count: 2 })
  })

  it('keeps what came before a stream was cut off', async () => {
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(bytes('heard'))
        await later(5)
        controller.error(new Error('timed out'))
      }
    })
    const read: string[] = []
    for await (const piece of readingAhead(stream)()) read.push(new TextDecoder().decode(piece))
    expect(read).toEqual(['heard'])
  })
})

/** Raw PCM made in odd-sized pieces, as a network hands it over: 0.25 s a sentence at 8 kHz, its bytes counting up. */
class PcmSpeaker extends SentenceSpeaker {
  protected override readonly streamFormat = 'pcm_s16le_8000'
  protected override get voiceName(): string {
    return 'test voice'
  }
  protected async synthesize(): Promise<ReadableStream<Uint8Array>> {
    const all = Uint8Array.from({ length: 4000 }, (_, at) => at % 251)
    const cuts = [0, 333, 1001, 1600, 2999, 4000]
    return new ReadableStream<Uint8Array>({
      start(controller) {
        for (let cut = 1; cut < cuts.length; cut += 1) controller.enqueue(all.slice(cuts[cut - 1], cuts[cut]))
        controller.close()
      }
    })
  }
}

describe('an answer voiced as raw PCM', () => {
  it('is sent on as it is made, in whole samples, with nothing lost, and the first piece says how long it took', async () => {
    const events: SpeechEventBody[] = []
    const speaker = new PcmSpeaker(async (event) => {
      events.push(event)
    })
    speaker.push('One sentence. ')
    speaker.finish()
    await speaker.done
    const pieces = events.flatMap((event) => (event.type === 'speech' ? [event] : []))
    expect(pieces.length).toBeGreaterThan(1)
    expect(pieces.every((piece) => piece.format === 'pcm_s16le_8000' && atob(piece.audio).length % 2 === 0)).toBe(true)
    expect(pieces.map((piece) => atob(piece.audio)).join('').length).toBe(4000)
    expect(pieces[0]!.timing).toMatchObject({ voice: 'test voice' })
    expect(pieces.slice(1).some((piece) => piece.timing)).toBe(false)
    expect(events.at(-1)).toEqual({ type: 'speech-end', count: pieces.length })
  })
})
