import { describe, it, expect } from 'vitest'
import {
  verifyAction,
  compareObservations,
  isMeaningful,
  fingerprint,
  ObservationLog,
  MEANINGFUL_SHARE,
  SMALLEST_MEASURABLE_LINES,
  type Observation
} from './actionVerify'

/** A window reporting this many ordinary lines, plus whatever is passed. */
function window_(lineCount: number, extra: string[] = [], title = 'Inbox', app = 'Mail'): Observation {
  const body = Array.from({ length: lineCount }, (_, i) => `row ${i}`)
  return { text: [...body, ...extra].join('\n'), window: title, app }
}

/** A clock, counter or progress figure that moves on its own. */
function ticking(at: string): Observation {
  return window_(SMALLEST_MEASURABLE_LINES * 2, [`last synced ${at}`])
}

/** Runs the verifier against a scripted sequence of readings, with no real waiting. */
function run(before: Observation | null, readings: (Observation | null)[], withinMs = 1_000) {
  let clock = 0
  let index = 0
  return verifyAction({
    before,
    observe: async () => readings[Math.min(index++, readings.length - 1)] ?? null,
    withinMs,
    everyMs: 60,
    sleep: async (ms) => {
      clock += ms
    },
    now: () => clock
  })
}

describe('deciding whether an action happened', () => {
  it('confirms an action that changed the window', async () => {
    const before = window_(30)
    const after = window_(30, ['Open', 'Save a copy', 'Export…', 'Print…', 'Close'])
    const outcome = await run(before, [after])
    expect(outcome.kind).toBe('landed')
  })

  it('reports that nothing happened when the window is unchanged', async () => {
    const before = window_(30)
    const outcome = await run(before, [window_(30)])
    expect(outcome.kind).toBe('nothing-changed')
  })

  it('is not fooled by a clock, which would call every action a success', async () => {
    const before = ticking('09:41')
    const outcome = await run(before, [ticking('09:42'), ticking('09:43'), ticking('09:44')])
    expect(outcome.kind).toBe('nothing-changed')
  })

  it('counts a new window title on its own, because a window does not rename itself', async () => {
    const before = window_(30, [], 'Inbox')
    const outcome = await run(before, [window_(30, [], 'Sent')])
    expect(outcome.kind).toBe('landed')
    if (outcome.kind === 'landed') expect(outcome.change.movedWindow).toBe(true)
  })

  it('counts a different app coming to the front', async () => {
    const before = window_(30, [], 'Inbox', 'Mail')
    const outcome = await run(before, [window_(30, [], 'Inbox', 'Safari')])
    expect(outcome.kind).toBe('landed')
  })

  it('takes any changed line in a window too small to take a share of', async () => {
    const before: Observation = { text: 'Name\nEmail\nSubscribe', window: 'Sign up', app: 'Safari' }
    const after: Observation = { text: 'Name\nEmail\nThanks', window: 'Sign up', app: 'Safari' }
    const outcome = await run(before, [after])
    expect(outcome.kind).toBe('landed')
  })

  it('waits for a slow app instead of calling it a failure', async () => {
    const before = window_(30)
    const slow = [window_(30), window_(30), window_(30), window_(30, ['Saved'])]
    const outcome = await run(before, slow)
    expect(outcome.kind).toBe('landed')
    if (outcome.kind === 'landed') expect(outcome.waitedMs).toBeGreaterThan(0)
  })

  it('returns the moment a quick app responds rather than waiting out the deadline', async () => {
    const before = window_(30)
    const outcome = await run(before, [window_(30, ['Saved'])], 5_000)
    expect(outcome.kind).toBe('landed')
    if (outcome.kind === 'landed') expect(outcome.waitedMs).toBe(0)
  })

  it('catches a single word of confirmation arriving in a long window', async () => {
    // Far too small a share of the window to clear the threshold, and exactly what a person reads.
    const before = window_(60)
    const outcome = await run(before, [window_(60, ['Saved'])])
    expect(outcome.kind).toBe('landed')
    if (outcome.kind === 'landed') {
      expect(outcome.change.share).toBeLessThan(MEANINGFUL_SHARE)
      expect(outcome.change.resized).toBe(true)
    }
  })

  it('cannot tell a toggle from a clock in a window too short to measure, and believes the action', async () => {
    // The documented limit: one line replaced in place, in a window of a few lines. Erring towards
    // believing it is the safer of the two mistakes, because the alternative is retrying a step
    // that already worked.
    const before: Observation = { text: 'Wi-Fi\nBluetooth: Off', window: 'Settings', app: 'System Settings' }
    const after: Observation = { text: 'Wi-Fi\nBluetooth: On', window: 'Settings', app: 'System Settings' }
    expect((await run(before, [after])).kind).toBe('landed')
  })

  it('says it cannot tell, rather than claiming success, when the window reports nothing', async () => {
    const outcome = await run(window_(30), [null, null, null])
    expect(outcome.kind).toBe('unobservable')
  })

  it('says it cannot tell when the window could not be read before the action either', async () => {
    const outcome = await run(null, [window_(30, ['Saved'])])
    expect(outcome.kind).toBe('unobservable')
  })

  it('never reports success for a window that went silent', async () => {
    const outcome = await run(window_(30), [null])
    expect(outcome.kind).not.toBe('landed')
  })
})

describe('measuring how much of a window changed', () => {
  it('is zero for the same reading twice', () => {
    expect(compareObservations(window_(30), window_(30)).share).toBe(0)
  })

  it('grows with the amount replaced', () => {
    const small = compareObservations(window_(40), window_(40, ['one more']))
    const large = compareObservations(window_(40), window_(4))
    expect(large.share).toBeGreaterThan(small.share)
  })

  it('keeps one moving line below the threshold in a window with plenty of lines', () => {
    const change = compareObservations(ticking('09:41'), ticking('09:42'))
    expect(change.share).toBeLessThan(MEANINGFUL_SHARE)
    expect(isMeaningful(change, SMALLEST_MEASURABLE_LINES * 2)).toBe(false)
  })

  it('treats two empty readings as no change rather than dividing by nothing', () => {
    const change = compareObservations({ text: '' }, { text: '' })
    expect(change.share).toBe(0)
    expect(isMeaningful(change, 0)).toBe(false)
  })
})

describe('not sending the model the same screen twice', () => {
  it('gives the same reading the same name and a changed one a different name', () => {
    expect(fingerprint(window_(30))).toBe(fingerprint(window_(30)))
    expect(fingerprint(window_(30))).not.toBe(fingerprint(window_(30, ['Saved'])))
  })

  it('tells apart two readings that differ only by which window they are', () => {
    expect(fingerprint(window_(30, [], 'Inbox'))).not.toBe(fingerprint(window_(30, [], 'Sent')))
  })

  it('sends a reading once and refuses the repeat', () => {
    const log = new ObservationLog()
    expect(log.worthSending(window_(30))).toBe(true)
    expect(log.worthSending(window_(30))).toBe(false)
    expect(log.counts.repeatsSkipped).toBe(1)
  })

  it('sends it again once the screen has moved on', () => {
    const log = new ObservationLog()
    log.worthSending(window_(30))
    expect(log.worthSending(window_(30, ['Saved']))).toBe(true)
  })
})

describe('what the run amounted to', () => {
  it('keeps each outcome apart, so a run that did nothing cannot read as a run that worked', async () => {
    const log = new ObservationLog()
    log.note(await run(window_(30), [window_(30, ['Saved'])]))
    log.note(await run(window_(30), [window_(30)]))
    log.note(await run(window_(30), [null]))
    expect(log.counts).toMatchObject({ landed: 1, nothingChanged: 1, unobservable: 1 })
    expect(log.summary()).toContain('1 changed nothing')
  })

  it('starts over on reset', () => {
    const log = new ObservationLog()
    log.worthSending(window_(30))
    log.note({ kind: 'nothing-changed', waitedMs: 0 })
    log.reset()
    expect(log.counts.nothingChanged).toBe(0)
    expect(log.worthSending(window_(30))).toBe(true)
  })
})
