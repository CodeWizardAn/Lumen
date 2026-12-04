import { describe, expect, it } from 'vitest'
import { drawOutline, outlineThickness, ringInCrop } from './ringOutline'

const WHITE = [255, 255, 255, 255]
const RED_BGRA = [40, 40, 255, 255]

function blank(width: number, height: number): Uint8Array {
  const bitmap = new Uint8Array(width * height * 4)
  for (let index = 0; index < bitmap.length; index += 4) bitmap.set(WHITE, index)
  return bitmap
}
const pixel = (bitmap: Uint8Array, width: number, x: number, y: number): number[] => Array.from(bitmap.slice((y * width + x) * 4, (y * width + x) * 4 + 4))

describe('drawOutline', () => {
  it('frames the rect from the outside and leaves what is inside it alone', () => {
    const bitmap = blank(30, 20)
    drawOutline(bitmap, 30, 20, { left: 10, top: 6, right: 20, bottom: 12 }, 2)
    // Just outside each side, and a corner of the frame.
    expect(pixel(bitmap, 30, 15, 5)).toEqual(RED_BGRA)
    expect(pixel(bitmap, 30, 15, 12)).toEqual(RED_BGRA)
    expect(pixel(bitmap, 30, 9, 9)).toEqual(RED_BGRA)
    expect(pixel(bitmap, 30, 20, 9)).toEqual(RED_BGRA)
    expect(pixel(bitmap, 30, 8, 4)).toEqual(RED_BGRA)
    // Inside the rect, and well away from the frame, nothing changed.
    expect(pixel(bitmap, 30, 12, 8)).toEqual(WHITE)
    expect(pixel(bitmap, 30, 10, 6)).toEqual(WHITE)
    expect(pixel(bitmap, 30, 19, 11)).toEqual(WHITE)
    expect(pixel(bitmap, 30, 2, 2)).toEqual(WHITE)
    expect(pixel(bitmap, 30, 25, 15)).toEqual(WHITE)
  })

  it('cuts a frame that runs past the edge off instead of failing', () => {
    const bitmap = blank(12, 8)
    expect(() => drawOutline(bitmap, 12, 8, { left: 0, top: 0, right: 12, bottom: 8 }, 3)).not.toThrow()
    expect(pixel(bitmap, 12, 5, 4)).toEqual(WHITE)
    expect(bitmap.length).toBe(12 * 8 * 4)
  })
})

describe('ringInCrop', () => {
  const region = { left: 0.1, top: 0.2, right: 0.5, bottom: 0.4 }

  it('finds the ring in the crop, in pixels of the crop', () => {
    const rect = ringInCrop({ left: 0.2, top: 0.25, right: 0.4, bottom: 0.35 }, region, 400, 200)
    expect(rect).toEqual({ left: 100, top: 50, right: 300, bottom: 150 })
  })

  it('keeps a ring that pokes out of the crop inside it', () => {
    const rect = ringInCrop({ left: 0.05, top: 0.1, right: 0.6, bottom: 0.45 }, region, 400, 200)
    expect(rect).toEqual({ left: 0, top: 0, right: 400, bottom: 200 })
  })

  it('gives nothing for a ring outside the crop, or nonsense sizes', () => {
    expect(ringInCrop({ left: 0.6, top: 0.5, right: 0.8, bottom: 0.7 }, region, 400, 200)).toBeNull()
    expect(ringInCrop({ left: 0.2, top: 0.25, right: 0.4, bottom: 0.35 }, region, 0, 200)).toBeNull()
    expect(ringInCrop({ left: 0.2, top: 0.25, right: 0.4, bottom: 0.35 }, { left: 0.5, top: 0.5, right: 0.5, bottom: 0.6 }, 400, 200)).toBeNull()
  })
})

describe('outlineThickness', () => {
  it('is 4 px on a 1600 px crop and never under 3', () => {
    expect(outlineThickness(1600, 300)).toBe(4)
    expect(outlineThickness(240, 160)).toBe(3)
  })
})
