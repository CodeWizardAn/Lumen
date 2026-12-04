import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QuestionStream } from './questionStream'

/** Stands in for the browser socket: records what is sent, and lets a test play Deepgram's side. */
class FakeSocket {
  static readonly OPEN = 1
  static instances: FakeSocket[] = []
  readyState = 0
  binaryType = ''
  sent: Array<string | ArrayBuffer> = []
  /** What Deepgram says when asked to finish; null leaves the request unanswered. */
  replyToFinalize: Array<Record<string, unknown>> | null = []
  private listeners: Record<string, Array<(event: unknown) => void>> = {}

  constructor(
    readonly url: string,
    readonly protocols: string[]
  ) {
    FakeSocket.instances.push(this)
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    ;(this.listeners[type] ??= []).push(listener)
  }

  open(): void {
    this.readyState = FakeSocket.OPEN
    this.emit('open', {})
  }

  say(message: Record<string, unknown>): void {
    this.emit('message', { data: JSON.stringify(message) })
  }

  send(data: string | ArrayBuffer): void {
    this.sent.push(data)
    if (typeof data === 'string' && (JSON.parse(data) as { type: string }).type === 'Finalize' && this.replyToFinalize) {
      for (const message of this.replyToFinalize) queueMicrotask(() => this.say(message))
    }
  }

  close(): void {
    this.readyState = 3
  }

  private emit(type: string, event: unknown): void {
    for (const listener of this.listeners[type] ?? []) listener(event)
  }
}

const result = (transcript: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: 'Results',
  is_final: true,
  channel: { alternatives: [{ transcript, confidence: 0.9, languages: ['en'] }] },
  ...extra
})

let processor: { onaudioprocess: ((event: unknown) => void) | null; connect: () => void }
const stopTrack = vi.fn()
const openMicrophone = vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] }) as unknown as MediaStream)

function speak(samples = 2048): void {
  processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(samples).fill(0.1) } })
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  FakeSocket.instances = []
  processor = { onaudioprocess: null, connect: vi.fn() }
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal(
    'AudioContext',
    vi.fn().mockImplementation(() => ({
      createMediaStreamSource: () => ({ connect: vi.fn() }),
      createScriptProcessor: () => processor,
      destination: {},
      close: vi.fn().mockResolvedValue(undefined)
    }))
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('a question streamed while the keys are held', () => {
  it('is written out by the time they are let go, with the short-lived token as the socket protocol', async () => {
    const stream = new QuestionStream(openMicrophone)
    await stream.start(Promise.resolve({ url: 'wss://listen.example', token: 'short-lived' }), {})
    await tick()
    const socket = FakeSocket.instances[0]!
    expect(socket.protocols).toEqual(['bearer', 'short-lived'])
    socket.open()
    speak()
    socket.say(result('what is'))
    socket.replyToFinalize = [result('this', { from_finalize: true })]

    const heard = await stream.finish()
    expect(heard).toEqual({ text: 'what is this', language: 'en', confidence: 0.9 })
    // It asked for the last words at once, then closed the stream politely.
    const control = socket.sent.filter((data): data is string => typeof data === 'string').map((data) => (JSON.parse(data) as { type: string }).type)
    expect(control).toEqual(['Finalize', 'CloseStream'])
    expect(stopTrack).toHaveBeenCalled()
  })

  it('keeps what was said before the socket opened, and sends it once it does', async () => {
    let giveAddress: (where: { url: string; token: string }) => void = () => undefined
    const stream = new QuestionStream(openMicrophone)
    await stream.start(new Promise((resolve) => (giveAddress = resolve)), {})
    speak()
    speak()
    giveAddress({ url: 'wss://listen.example', token: 't' })
    await tick()
    const socket = FakeSocket.instances[0]!
    expect(socket.sent).toHaveLength(0)
    socket.open()
    expect(socket.sent.filter((data) => data instanceof ArrayBuffer)).toHaveLength(2)
    stream.cancel()
  })

  it('gives nothing back when there is no live stream, so the recording is asked with instead', async () => {
    const stream = new QuestionStream(openMicrophone)
    await stream.start(Promise.resolve(null), {})
    speak()
    expect(await stream.finish()).toBeNull()
    expect(FakeSocket.instances).toHaveLength(0)
  })

  it('gives nothing back when the last words never come, rather than half a question', async () => {
    const stream = new QuestionStream(openMicrophone)
    await stream.start(Promise.resolve({ url: 'wss://listen.example', token: 't' }), {})
    await tick()
    const socket = FakeSocket.instances[0]!
    socket.open()
    socket.say(result('what is'))
    socket.replyToFinalize = null
    expect(await stream.finish()).toBeNull()
  })

  it('gives nothing back for silence', async () => {
    const stream = new QuestionStream(openMicrophone)
    await stream.start(Promise.resolve({ url: 'wss://listen.example', token: 't' }), {})
    await tick()
    const socket = FakeSocket.instances[0]!
    socket.open()
    socket.replyToFinalize = [result('', { from_finalize: true })]
    expect(await stream.finish()).toBeNull()
  })
})
