import { beforeEach, describe, expect, it, vi } from 'vitest'

/** The real key codes, with only the hook itself replaced: a fake code would test nothing. */
const listeners: Record<string, (event: { keycode: number; ctrlKey?: boolean; altKey?: boolean }) => void> = {}
vi.mock('uiohook-napi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('uiohook-napi')>()
  return {
    UiohookKey: actual.UiohookKey,
    uIOhook: {
      on: (event: string, listener: (keyEvent: { keycode: number; ctrlKey?: boolean; altKey?: boolean }) => void) => void (listeners[event] = listener),
      start: () => undefined,
      stop: () => undefined
    }
  }
})

const { UiohookKey } = await import('uiohook-napi')
const { PushToTalkMonitor } = await import('./pushToTalk')

function monitorWatching(): { events: string[] } {
  const monitor = new PushToTalkMonitor()
  const events: string[] = []
  for (const name of ['dictation-arm', 'dictation-disarm', 'dictation-start', 'dictation-end', 'dictation-tap', 'dictation-cancel'] as const) {
    monitor.on(name, () => events.push(name))
  }
  monitor.start()
  return { events }
}

const RIGHT_ALT = { keycode: UiohookKey.AltRight, altKey: true }

beforeEach(() => {
  vi.useFakeTimers()
})

describe('the microphone opens on the keydown', () => {
  it('arms the moment right Alt goes down, before the hold is confirmed', () => {
    const { events } = monitorWatching()
    listeners['keydown']!(RIGHT_ALT)
    expect(events).toEqual(['dictation-arm'])
    vi.advanceTimersByTime(300)
    expect(events).toEqual(['dictation-arm', 'dictation-start'])
  })

  it('throws away a tap: nothing said in that quarter second is kept', () => {
    const { events } = monitorWatching()
    listeners['keydown']!(RIGHT_ALT)
    vi.advanceTimersByTime(100)
    listeners['keyup']!(RIGHT_ALT)
    expect(events).toEqual(['dictation-arm', 'dictation-tap', 'dictation-disarm'])
  })

  it('throws it away when right Alt turns out to be part of a shortcut', () => {
    const { events } = monitorWatching()
    listeners['keydown']!(RIGHT_ALT)
    listeners['keydown']!({ keycode: UiohookKey.E, altKey: true })
    expect(events).toEqual(['dictation-arm', 'dictation-disarm'])
    vi.advanceTimersByTime(300)
    expect(events).toEqual(['dictation-arm', 'dictation-disarm'])
  })

  it('disarms once, however the press ends', () => {
    const { events } = monitorWatching()
    listeners['keydown']!(RIGHT_ALT)
    listeners['keydown']!({ keycode: UiohookKey.E, altKey: true })
    listeners['keyup']!(RIGHT_ALT)
    expect(events.filter((event) => event === 'dictation-disarm')).toHaveLength(1)
  })

  it('a held dictation ends without a second disarm: its audio is the dictation', () => {
    const { events } = monitorWatching()
    listeners['keydown']!(RIGHT_ALT)
    vi.advanceTimersByTime(300)
    listeners['keyup']!(RIGHT_ALT)
    expect(events).toEqual(['dictation-arm', 'dictation-start', 'dictation-end'])
  })

  it('supports customizable dictation (CapsLock) and voice question (F8) hotkeys', () => {
    const monitor = new PushToTalkMonitor()
    const events: string[] = []
    for (const name of ['press', 'release', 'dictation-arm', 'dictation-start', 'dictation-end'] as const) {
      monitor.on(name, () => events.push(name))
    }
    monitor.start()
    monitor.setHotkeys({ dictationKey: 'caps-lock', askKey: 'f8' })

    listeners['keydown']!({ keycode: UiohookKey.F8 })
    listeners['keyup']!({ keycode: UiohookKey.F8 })
    listeners['keydown']!({ keycode: UiohookKey.CapsLock })
    vi.advanceTimersByTime(300)
    listeners['keyup']!({ keycode: UiohookKey.CapsLock })

    expect(events).toEqual(['press', 'release', 'dictation-arm', 'dictation-start', 'dictation-end'])
  })
})
