import { describe, expect, it } from 'vitest'
import { columnsFor } from './masonry'

describe('columnsFor', () => {
  it('fits as many columns as the width allows, with the gaps between them', () => {
    expect(columnsFor(790, 340, 16)).toBe(2)
    expect(columnsFor(1100, 340, 16)).toBe(3)
    expect(columnsFor(1180, 340, 16)).toBe(3)
  })

  it('is one column when narrow, never zero', () => {
    expect(columnsFor(500, 340, 16)).toBe(1)
    expect(columnsFor(0, 340, 16)).toBe(1)
    expect(columnsFor(Number.NaN, 340, 16)).toBe(1)
  })

  it('stops at the most columns', () => {
    expect(columnsFor(4000, 250, 16)).toBe(4)
    expect(columnsFor(4000, 250, 16, 3)).toBe(3)
  })
})
