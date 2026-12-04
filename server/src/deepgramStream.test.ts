import { afterEach, describe, expect, it, vi } from 'vitest'
import { DeepgramStreamingSpeaker } from './deepgramStream'
import type { SpeechEventBody } from './elevenLabsSpeech'

/** Stands in for the socket a Worker gets from an upgrade fetch. */
class FakeSocket {
  readonly sent: Array<Record<string, string>> = []
  readyState = 1
  binaryType = ''
  isClosed = false
  private readonly listeners: Record<string, Array<(event: unknown) => void>> = {}
  accept(): void {}
  addEventListener(type: string, listener: (event: unknown) => void): void {
    ;(this.listeners[type] ??= []).push(listener)
  }
  send(message: string): void {
    this.sent.push(JSON.parse(message) as Record<string, string>)
  }
  close(): void {
    this.isClosed = true
  }
  audio(byteCount: number): void {
    this.listeners['message']?.forEach((listener) => listener({ data: new Uint8Array(byteCount).fill(7).buffer }))
  }
  flushed(): void {
    this.listeners['message']?.forEach((listener) => listener({ data: JSON.stringify({ type: 'Flushed', sequence_id: 0 }) }))
  }
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
const kinds = (socket: FakeSocket): string[] => socket.sent.map((message) => message.type!)

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('an answer voiced over one Deepgram socket', () => {
  it('speaks and flushes each sentence as it ends, passes the audio on as it comes, and closes only after the last flush', async () => {
    const socket = new FakeSocket()
    vi.stubGlobal('WebSocket', { READY_STATE_OPEN: 1 })
    const fetchSpy = vi.fn(async () => ({ webSocket: socket }))
    vi.stubGlobal('fetch', fetchSpy)
    const events: SpeechEventBody[] = []
    const speaker = new DeepgramStreamingSpeaker('key', 'aura-2-odysseus-en', async (event) => {
      events.push(event)
    })
    expect(String((fetchSpy.mock.calls[0] as unknown[])[0])).toContain('model=aura-2-odysseus-en')

    speaker.push('Fifteen percent of 840 is 126. Ten per')
    await settle()
    expect(socket.sent).toEqual([{ type: 'Speak', text: 'Fifteen percent of 840 is 126.' }, { type: 'Flush' }])

    socket.audio(6_001)
    socket.flushed()
    speaker.push('cent is 84.')
    speaker.finish()
    await settle()
    expect(kinds(socket)).toEqual(['Speak', 'Flush', 'Speak', 'Flush'])
    expect(kinds(socket)).not.toContain('Close')

    socket.audio(3)
    socket.flushed()
    await speaker.done
    await settle()
    expect(kinds(socket).at(-1)).toBe('Close')
    expect(socket.isClosed).toBe(true)

    const pieces = events.flatMap((event) => (event.type === 'speech' ? [event] : []))
    expect(pieces.every((piece) => piece.format === 'pcm_s16le_24000' && atob(piece.audio).length % 2 === 0)).toBe(true)
    expect(pieces.map((piece) => atob(piece.audio).length).reduce((total, length) => total + length, 0)).toBe(6_004)
    expect(pieces[0]!.timing?.voice).toContain('aura-2-odysseus-en')
    expect(events.at(-1)).toEqual({ type: 'speech-end', count: pieces.length })
  })

  it('falls back to a sentence at a time when the socket will not open, and still ends the answer', async () => {
    vi.stubGlobal('WebSocket', { READY_STATE_OPEN: 1 })
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const events: SpeechEventBody[] = []
    const speaker = new DeepgramStreamingSpeaker('key', 'aura-2-odysseus-en', async (event) => {
      events.push(event)
    })
    speaker.push('Hello there. ')
    speaker.finish()
    await speaker.done
    expect(events.at(-1)).toMatchObject({ type: 'speech-end' })
  })
})
