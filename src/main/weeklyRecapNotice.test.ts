import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** A stand-in for Electron's Notification: the test decides which events the "system" sends back. */
const system = vi.hoisted(() => ({ supported: true, made: [] as Array<{ emit: (event: string) => void; options: { title: string; body: string } }> }))
let folder = ''

vi.mock('electron', () => {
  class FakeNotification {
    private handlers = new Map<string, Array<() => void>>()
    constructor(public options: { title: string; body: string }) {
      system.made.push(this)
    }
    static isSupported(): boolean {
      return system.supported
    }
    on(event: string, handler: () => void): this {
      this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler])
      return this
    }
    emit(event: string): void {
      for (const handler of this.handlers.get(event) ?? []) handler()
    }
    show(): void {}
  }
  return { app: { getPath: () => folder }, Notification: FakeNotification }
})

const { WeeklyRecapNotice } = await import('./weeklyRecapNotice')
const { ScrapStore } = await import('./scrapStore')

// Thursday 12 November 2026, 10:00 local.
const NOW = new Date(2026, 10, 12, 10, 0).getTime()
const opened: Array<{ title: string; points: string[] }> = []
const logged: string[] = []

function setUp(scrapCount: number, enabled = true, now = NOW): InstanceType<typeof WeeklyRecapNotice> {
  let counter = 0
  const store = new ScrapStore({ filePath: join(folder, 'scraps.json'), now: () => now - 3_600_000, newId: () => `scrap-${(counter += 1)}` })
  for (let index = 0; index < scrapCount; index += 1) store.add({ title: `Secret plan ${index}`, note: 'About it', said: 'something private' })
  return new WeeklyRecapNotice({
    store,
    isEnabled: () => enabled,
    onOpen: (card) => opened.push({ title: card.title, points: card.points }),
    log: (line) => logged.push(line),
    now: () => now
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  folder = mkdtempSync(join(tmpdir(), 'wiser-recap-'))
  system.supported = true
  system.made.length = 0
  opened.length = 0
  logged.length = 0
})

afterEach(() => {
  vi.useRealTimers()
  rmSync(folder, { recursive: true, force: true })
})

describe('the weekly recap notice', () => {
  it('is a notification, and a click opens the recap card', () => {
    const recap = setUp(4)
    recap.check()
    expect(system.made).toHaveLength(1)
    expect(system.made[0]!.options.title).toBe('Your week in Wiser')
    expect(system.made[0]!.options.body).toContain('You kept 4 things this week')
    system.made[0]!.emit('show')
    vi.advanceTimersByTime(10_000)
    expect(opened).toEqual([])
    system.made[0]!.emit('click')
    expect(opened).toHaveLength(1)
    expect(opened[0]!.title).toBe('Your week in Wiser')
  })

  it('never opens the card by itself when the system shows nothing', () => {
    setUp(3).check()
    vi.advanceTimersByTime(3_000)
    expect(opened).toHaveLength(0)
    expect(logged.some((line) => line.startsWith('weekly recap:') && line.includes('kept in the menu-bar menu instead'))).toBe(true)
  })

  it('shows once a week, not on every check, and not again after a restart', () => {
    const recap = setUp(3)
    recap.check()
    recap.check()
    expect(system.made).toHaveLength(1)
    const restarted = new WeeklyRecapNotice({ store: new ScrapStore({ filePath: join(folder, 'scraps.json') }), isEnabled: () => true, onOpen: () => {}, log: () => {}, now: () => NOW })
    restarted.check()
    expect(system.made).toHaveLength(1)
  })

  it('shows again the next week', () => {
    const recap = setUp(3)
    recap.check()
    const nextMonday = new Date(2026, 10, 16, 9, 30).getTime()
    const later = new WeeklyRecapNotice({
      store: new ScrapStore({ filePath: join(folder, 'scraps.json') }),
      isEnabled: () => true,
      onOpen: () => {},
      log: () => {},
      now: () => nextMonday
    })
    // The scraps are now 6 days old: still inside the week.
    later.check()
    expect(system.made).toHaveLength(2)
  })

  it('stays quiet when they kept less than three things, without using up the week', () => {
    const recap = setUp(2)
    recap.check()
    expect(system.made).toHaveLength(0)
    expect(recap.showNow()).toBe(false)
  })

  it('stays quiet while their Settings choice is off, and before 9', () => {
    setUp(5, false).check()
    setUp(5, true, new Date(2026, 10, 12, 8, 30).getTime()).check()
    expect(system.made).toHaveLength(0)
  })

  it('"show now" works any day and does not use up the week', () => {
    const recap = setUp(3)
    expect(recap.showNow()).toBe(true)
    recap.check()
    expect(system.made).toHaveLength(2)
  })

  it('never says what was in it in the log', () => {
    const recap = setUp(3)
    recap.check()
    vi.advanceTimersByTime(3_000)
    expect(logged.join('\n')).not.toMatch(/secret|plan|private/i)
  })
})
