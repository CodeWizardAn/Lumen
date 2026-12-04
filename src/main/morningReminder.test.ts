import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** A stand-in for Electron's Notification: the test decides which events the "system" sends back. */
const system = vi.hoisted(() => ({ supported: true, events: [] as string[], made: [] as Array<{ emit: (event: string) => void }> }))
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

const { MorningReminder } = await import('./morningReminder')
const { ScrapStore } = await import('./scrapStore')
const { setUnseenNoticeKeeper } = await import('./quietNotice')
/** Reminders the system didn't show, as the menu-bar menu would hold them. */
const waiting: Array<{ title: string; open: () => void }> = []
setUnseenNoticeKeeper((notice) => waiting.push(notice))

const MORNING = new Date(2026, 10, 12, 9, 30).getTime()
const opened: string[] = []
const logged: string[] = []

function setUp(): InstanceType<typeof MorningReminder> {
  const store = new ScrapStore({ filePath: join(folder, 'scraps.json'), now: () => MORNING - 3 * 24 * 3_600_000, newId: () => 'scrap-1' })
  store.add({ title: 'Tool library', note: 'A shared drill locker', said: 'a tool library for apartments' })
  return new MorningReminder({ store, isEnabled: () => true, onOpen: (id) => opened.push(id), log: (line) => logged.push(line), now: () => MORNING })
}

beforeEach(() => {
  vi.useFakeTimers()
  folder = mkdtempSync(join(tmpdir(), 'wiser-reminder-'))
  system.supported = true
  system.made.length = 0
  opened.length = 0
  logged.length = 0
  waiting.length = 0
})

afterEach(() => {
  vi.useRealTimers()
  rmSync(folder, { recursive: true, force: true })
})

describe('the morning reminder', () => {
  it('is only a notification when the system shows it, and a click opens the scrap', () => {
    const reminder = setUp()
    expect(reminder.showNow()).toBe(true)
    system.made[0]!.emit('show')
    vi.advanceTimersByTime(10_000)
    expect(opened).toEqual([])
    system.made[0]!.emit('click')
    expect(opened).toEqual(['scrap-1'])
  })

  it('never puts the scrap on screen by itself when the system shows nothing: it waits in the menu until picked', () => {
    const reminder = setUp()
    reminder.showNow()
    vi.advanceTimersByTime(10_000)
    expect(opened).toEqual([])
    expect(waiting).toHaveLength(1)
    expect(logged.some((line) => line.includes('kept in the menu-bar menu instead'))).toBe(true)
    waiting[0]!.open()
    expect(opened).toEqual(['scrap-1'])
  })

  it('waits in the menu once when the system refuses it', () => {
    const reminder = setUp()
    reminder.showNow()
    system.made[0]!.emit('failed')
    vi.advanceTimersByTime(10_000)
    expect(opened).toEqual([])
    expect(waiting).toHaveLength(1)
  })

  it('waits in the menu when notifications are not available at all', () => {
    system.supported = false
    setUp().showNow()
    expect(opened).toEqual([])
    expect(waiting).toHaveLength(1)
  })

  it('never says which scrap in the log', () => {
    const reminder = setUp()
    reminder.showNow()
    vi.advanceTimersByTime(3_000)
    expect(logged.join('\n')).not.toMatch(/tool library|drill/i)
  })

  it("brings one back on the day's check, once", () => {
    const reminder = setUp()
    reminder.check()
    system.made[0]!.emit('show')
    reminder.check()
    expect(system.made.length).toBe(1)
  })
})
