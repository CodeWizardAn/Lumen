import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DeepgramDictation } from './deepgramDictation'

/** Stands in for the browser socket: records what is sent, and lets a test play Deepgram's side. */
class FakeSocket {
  static readonly OPEN = 1
  static instances: FakeSocket[] = []
  readyState = 0
  binaryType = ''
  sent: Array<string | ArrayBuffer> = []
  replyToFinalize: Array<Record<string, unknown>> = []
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

  fail(): void {
    this.emit('error', {})
  }

  say(message: Record<string, unknown>): void {
    this.emit('message', { data: JSON.stringify(message) })
  }

  send(data: string | ArrayBuffer): void {
    this.sent.push(data)
    if (typeof data === 'string' && (JSON.parse(data) as { type: string }).type === 'Finalize') {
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

const words = (transcript: string, flags: Record<string, boolean> = {}): Record<string, unknown> => ({
  type: 'Results',
  channel: { alternatives: [{ transcript }] },
  ...flags
})

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
const openMicrophone = vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] }) as unknown as MediaStream)

beforeEach(() => {
  FakeSocket.instances = []
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.stubGlobal(
    'AudioContext',
    vi.fn().mockImplementation(() => ({
      createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      createScriptProcessor: () => ({ onaudioprocess: null, connect: vi.fn(), disconnect: vi.fn() }),
      destination: {},
      close: vi.fn().mockResolvedValue(undefined)
    }))
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

async function started(): Promise<{ dictation: DeepgramDictation; socket: FakeSocket; partials: string[]; committed: string[]; failures: string[] }> {
  const partials: string[] = []
  const committed: string[] = []
  const failures: string[] = []
  const dictation = new DeepgramDictation(
    { onPartial: (text) => partials.push(text), onCommitted: (text) => committed.push(text), onFailed: (reason) => failures.push(reason) },
    openMicrophone
  )
  await dictation.start(Promise.resolve({ url: 'wss://listen.example', token: 'short-lived' }), {})
  await tick()
  const socket = FakeSocket.instances[0]!
  socket.open()
  return { dictation, socket, partials, committed, failures }
}

describe('dictation streamed to Deepgram', () => {
  it('shows words as they are said and types the phrase when a pause ends it', async () => {
    const { dictation, socket, partials, committed } = await started()
    expect(socket.protocols).toEqual(['bearer', 'short-lived'])
    socket.say(words('send the'))
    socket.say(words('send the report', { is_final: true }))
    socket.say(words('by'))
    socket.say(words('by Friday', { is_final: true, speech_final: true }))
    expect(partials).toEqual(['send the', 'send the report', 'send the report by'])
    expect(committed).toEqual(['send the report by Friday'])
    dictation.cancel()
  })

  it('types the last words when the key is let go, without waiting for a pause', async () => {
    const { dictation, socket, committed } = await started()
    socket.say(words('and one more', { is_final: true }))
    socket.replyToFinalize = [words('thing', { is_final: true, from_finalize: true })]
    await dictation.finish()
    expect(committed).toEqual(['and one more thing'])
    const control = socket.sent.filter((data): data is string => typeof data === 'string').map((data) => (JSON.parse(data) as { type: string }).type)
    expect(control).toEqual(['Finalize', 'CloseStream'])
  })

  it('says when the connection fails, so the recording made alongside is sent instead', async () => {
    const { socket, failures } = await started()
    socket.fail()
    expect(failures).toEqual(['connection error'])
  })

  it('holds the words while they speak and types the whole dictation once, cleaned, on release', async () => {
    const partials: string[] = []
    const committed: string[] = []
    const cleaned: string[] = []
    const dictation = new DeepgramDictation(
      { onPartial: (text) => partials.push(text), onCommitted: (text) => committed.push(text), onFailed: () => undefined },
      openMicrophone,
      async (heard) => {
        cleaned.push(heard)
        return 'Ask Nikhil to push it by Friday.'
      }
    )
    await dictation.start(Promise.resolve({ url: 'wss://listen.example', token: 't' }), {})
    await tick()
    const socket = FakeSocket.instances[0]!
    socket.open()
    socket.say(words('ask nikhil to push it', { is_final: true, speech_final: true }))
    expect(committed).toEqual([])
    expect(partials.at(-1)).toBe('ask nikhil to push it')
    socket.replyToFinalize = [words('by friday', { is_final: true, from_finalize: true })]
    await dictation.finish()
    expect(cleaned).toEqual(['ask nikhil to push it by friday'])
    expect(committed).toEqual(['Ask Nikhil to push it by Friday.'])
  })

  it('types the words as heard when the cleanup does not come back', async () => {
    const committed: string[] = []
    const dictation = new DeepgramDictation({ onPartial: () => undefined, onCommitted: (text) => committed.push(text), onFailed: () => undefined }, openMicrophone, async () => null)
    await dictation.start(Promise.resolve({ url: 'wss://listen.example', token: 't' }), {})
    await tick()
    const socket = FakeSocket.instances[0]!
    socket.open()
    socket.replyToFinalize = [words('send it friday', { is_final: true, from_finalize: true })]
    await dictation.finish()
    expect(committed).toEqual(['send it friday'])
  })

  it('keeps a shared warm AudioContext open across dictations and sends KeepAlive during pauses', async () => {
    vi.useFakeTimers()
    try {
      const close = vi.fn().mockResolvedValue(undefined)
      const sharedContext = {
        state: 'suspended',
        resume: vi.fn().mockResolvedValue(undefined),
        createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
        createScriptProcessor: () => ({ onaudioprocess: null, connect: vi.fn(), disconnect: vi.fn() }),
        destination: {},
        close
      } as unknown as AudioContext
      const dictation = new DeepgramDictation(
        { onPartial: () => undefined, onCommitted: () => undefined, onFailed: () => undefined },
        openMicrophone,
        undefined,
        () => sharedContext
      )
      await dictation.start(Promise.resolve({ url: 'wss://listen.example', token: 't' }), {})
      await Promise.resolve()
      const socket = FakeSocket.instances[0]!
      socket.open()
      vi.advanceTimersByTime(5_100)
      expect(socket.sent.some((item) => typeof item === 'string' && JSON.parse(item).type === 'KeepAlive')).toBe(true)
      dictation.cancel()
      expect(close).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})

