import { describe, expect, it } from 'vitest'
import { cleanMarkLabel, groundScreenMark, groundScreenMarkWithBox } from './markGrounding'
import type { ScreenMark } from './screenMarksChannel'
import type { DisplayBounds, OcrScreenManifest } from './screenText'

const BOUNDS: DisplayBounds = { x: 0, y: 0, width: 1000, height: 1000 }

const makeMark = (label: string, box: ScreenMark['box']): ScreenMark => ({
  index: 1,
  kind: 'circle',
  label,
  box,
  spokenCharsBefore: 0
})

describe('groundScreenMark', () => {
  it('snaps an off-by-one-line AI guess onto the exact OCR word box', () => {
    const manifest: OcrScreenManifest = {
      ok: true,
      count: 1,
      lines: [
        {
          text: 'Home YouTube Subscriptions',
          box: { x: 100, y: 100, width: 400, height: 30 },
          confidence: 0.99,
          words: [
            { text: 'Home', box: { x: 100, y: 100, width: 60, height: 24 } },
            { text: 'YouTube', box: { x: 200, y: 100, width: 90, height: 24 } },
            { text: 'Subscriptions', box: { x: 320, y: 100, width: 140, height: 24 } }
          ]
        }
      ]
    }

    // AI guessed one line below (top 0.14 instead of 0.10).
    const result = groundScreenMark(makeMark('YouTube', { top: 0.14, left: 0.19, bottom: 0.17, right: 0.29 }), manifest, BOUNDS)
    expect(result.source).toBe('ocr')
    expect(result.mark.box).toEqual({ top: 0.1, left: 0.2, bottom: 0.124, right: 0.29 })
  })

  it('picks the OCR match closest to the AI hint when the label appears twice', () => {
    const manifest: OcrScreenManifest = {
      ok: true,
      count: 2,
      lines: [
        {
          text: 'Settings',
          box: { x: 50, y: 50, width: 80, height: 20 },
          confidence: 0.98,
          words: [{ text: 'Settings', box: { x: 50, y: 50, width: 80, height: 20 } }]
        },
        {
          text: 'Settings',
          box: { x: 800, y: 800, width: 80, height: 20 },
          confidence: 0.98,
          words: [{ text: 'Settings', box: { x: 800, y: 800, width: 80, height: 20 } }]
        }
      ]
    }

    const result = groundScreenMark(makeMark('Settings', { top: 0.78, left: 0.79, bottom: 0.83, right: 0.89 }), manifest, BOUNDS)
    expect(result.source).toBe('ocr')
    expect(result.mark.box).toEqual({ top: 0.8, left: 0.8, bottom: 0.82, right: 0.88 })
  })

  it('falls back to the AI box for icon-only marks or distant matches', () => {
    const manifest: OcrScreenManifest = {
      ok: true,
      count: 1,
      lines: [
        {
          text: 'Settings',
          box: { x: 50, y: 50, width: 80, height: 20 },
          confidence: 0.98,
          words: [{ text: 'Settings', box: { x: 50, y: 50, width: 80, height: 20 } }]
        }
      ]
    }

    const aiBox = { top: 0.7, left: 0.7, bottom: 0.75, right: 0.75 }
    const result = groundScreenMark(makeMark('gear icon', aiBox), manifest, BOUNDS)
    expect(result.source).toBe('ai-box')
    expect(result.mark.box).toEqual(aiBox)
  })

  it('strips trailing UI nouns like "button" or "bar" so "Sign in button" snaps to "Sign in"', () => {
    const manifest: OcrScreenManifest = {
      ok: true,
      count: 1,
      lines: [
        {
          text: 'Sign in',
          box: { x: 850, y: 40, width: 80, height: 24 },
          confidence: 0.99,
          words: [
            { text: 'Sign', box: { x: 850, y: 40, width: 42, height: 24 } },
            { text: 'in', box: { x: 896, y: 40, width: 34, height: 24 } }
          ]
        }
      ]
    }

    const result = groundScreenMark(makeMark('Sign in button', { top: 0.06, left: 0.84, bottom: 0.09, right: 0.94 }), manifest, BOUNDS)
    expect(result.source).toBe('ocr')
    expect(result.mark.box).toEqual({ top: 0.04, left: 0.85, bottom: 0.064, right: 0.93 })
  })

  it('grounds icon-only controls from Accessibility or DOM bounds within the hint radius', () => {
    expect(cleanMarkLabel('Settings gear icon')).toBe('settings gear')
    const axResult = groundScreenMarkWithBox(
      makeMark('Settings gear icon', { top: 0.02, left: 0.9, bottom: 0.06, right: 0.95 }),
      { x: 920, y: 30, width: 24, height: 24 },
      BOUNDS,
      'ax'
    )
    expect(axResult.source).toBe('ax')
    expect(axResult.mark.box).toEqual({ top: 0.03, left: 0.92, bottom: 0.054, right: 0.944 })

    const domResult = groundScreenMarkWithBox(
      makeMark('Like', { top: 0.48, left: 0.25, bottom: 0.54, right: 0.32 }),
      { x: 270, y: 500, width: 28, height: 28 },
      BOUNDS,
      'dom'
    )
    expect(domResult.source).toBe('dom')
    expect(domResult.mark.box).toEqual({ top: 0.5, left: 0.27, bottom: 0.528, right: 0.298 })
  })
})
