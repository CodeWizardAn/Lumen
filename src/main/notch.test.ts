import { EventEmitter } from 'node:events'
import type { ChildProcess } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'

vi.mock('node:fs', () => ({ existsSync: () => true }))
const { Notch, notchModeFor } = await import('./notch')

function fakeHelper() {
  const lines: string[] = []
  const child = new EventEmitter() as ChildProcess & EventEmitter
  ;(child as unknown as { stdin: unknown }).stdin = { destroyed: false, write: (text: string) => lines.push(...text.trim().split('\n')), end: vi.fn(), on: () => undefined }
  return { child, lines }
}

describe('the notch', () => {
  it('shows a dictation over anything a question is doing, and rests when nothing is happening', () => {
    expect(notchModeFor(true, 'thinking')).toBe('dictating')
    expect(notchModeFor(false, 'listening')).toBe('listening')
    expect(notchModeFor(false, 'speaking')).toBe('speaking')
    expect(notchModeFor(false, 'quiet')).toBe('idle')
    expect(notchModeFor(false, 'error')).toBe('idle')
    expect(notchModeFor(false, null)).toBe('idle')
  })

  it('tells the helper each change once, flashes saves and errors, and sends the voice only while it shows', () => {
    const { child, lines } = fakeHelper()
    const notch = new Notch('/helper', () => undefined, () => child)
    notch.start()
    notch.level(0.5) // resting: nothing to show it in
    notch.voiceStatus('listening')
    notch.voiceStatus('listening')
    notch.level(0.42)
    notch.voiceStatus('thinking')
    notch.level(0.9) // thinking moves on its own
    notch.dictating(true)
    notch.dictating(false)
    notch.flash('saved')
    notch.voiceStatus('error')
    expect(lines).toEqual(['mode listening', 'level 0.420', 'mode thinking', 'mode dictating', 'mode thinking', 'flash saved', 'flash error', 'mode idle'])
  })

  it('does nothing without its helper', () => {
    const spawnHelper = vi.fn()
    new Notch(null, () => undefined, spawnHelper).start()
    expect(spawnHelper).not.toHaveBeenCalled()
  })
})

describe("Wiser's own look at the screen", () => {
  it('leaves the notch out of it, and puts it back even when the capture fails', async () => {
    const { child, lines } = fakeHelper()
    const notch = new Notch('/helper', () => undefined, () => child)
    notch.start()
    expect(await notch.whileHiddenFromCapture(async () => 'picture')).toBe('picture')
    await expect(notch.whileHiddenFromCapture(async () => Promise.reject(new Error('no permission')))).rejects.toThrow()
    expect(lines).toEqual(['capture hide', 'capture show', 'capture hide', 'capture show'])
  })
})
