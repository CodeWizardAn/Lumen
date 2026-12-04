import { beforeEach, describe, expect, it, vi } from 'vitest'

describe('who has the mouse', () => {
  let sent: string[]
  let setPointerModeFor: (source: string, mode: 'pass-through' | 'watch' | 'interactive') => void

  beforeEach(async () => {
    vi.resetModules()
    sent = []
    vi.stubGlobal('window', { wiser: { setPointerMode: (mode: string) => sent.push(mode) } })
    ;({ setPointerModeFor } = await import('./pointerModes'))
  })

  it('takes the most any part of the overlay needs', () => {
    setPointerModeFor('clear-marks', 'watch')
    setPointerModeFor('cards', 'pass-through')
    expect(sent.at(-1)).toBe('watch')
    setPointerModeFor('clear-marks', 'interactive')
    expect(sent.at(-1)).toBe('interactive')
  })

  it('hands the mouse back to their apps only once nothing wants it', () => {
    setPointerModeFor('cards', 'interactive')
    setPointerModeFor('clear-marks', 'watch')
    setPointerModeFor('cards', 'pass-through')
    expect(sent.at(-1)).toBe('watch')
    setPointerModeFor('clear-marks', 'pass-through')
    expect(sent.at(-1)).toBe('pass-through')
  })
})
