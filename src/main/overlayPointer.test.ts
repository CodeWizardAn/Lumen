import { describe, expect, it } from 'vitest'
import { mouseCatchingFor } from './overlayPointer'

describe('mouseCatchingFor', () => {
  it('lets clicks through a card, and catches them only over one, when the pen is away', () => {
    expect(mouseCatchingFor('pass-through', false)).toEqual({ ignore: true, forward: false })
    expect(mouseCatchingFor('watch', false)).toEqual({ ignore: true, forward: true })
    expect(mouseCatchingFor('interactive', false)).toEqual({ ignore: false, forward: false })
  })

  it('leaves the mouse with the pen while it is armed, whatever a card says', () => {
    expect(mouseCatchingFor('pass-through', true)).toBeNull()
    expect(mouseCatchingFor('watch', true)).toBeNull()
    expect(mouseCatchingFor('interactive', true)).toBeNull()
  })
})
