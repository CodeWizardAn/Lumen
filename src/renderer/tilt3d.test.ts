// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { enableSticker3D } from './tilt3d'

describe('enableSticker3D', () => {
  it('attaches pointer listeners and cleans up without errors', () => {
    const element = document.createElement('div')
    const cleanup = enableSticker3D(element)

    expect(typeof cleanup).toBe('function')

    // Simulate pointer move
    element.dispatchEvent(new PointerEvent('pointerenter', { clientX: 10, clientY: 10 }))
    element.dispatchEvent(new PointerEvent('pointermove', { clientX: 10, clientY: 10 }))
    element.dispatchEvent(new PointerEvent('pointerdown', { clientX: 10, clientY: 10 }))
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: 10, clientY: 10 }))
    element.dispatchEvent(new PointerEvent('pointerleave'))

    expect(() => cleanup()).not.toThrow()
  })
})
