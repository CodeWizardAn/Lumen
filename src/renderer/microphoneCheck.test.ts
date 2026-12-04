import { describe, expect, it } from 'vitest'
import { meterLevel, SPEECH_RMS_THRESHOLD, SpeechDetector } from './microphoneCheck'

describe('hearing a voice', () => {
  it('is not fooled by a quiet room, however long it listens', () => {
    const detector = new SpeechDetector()
    let heard = false
    for (let sample = 0; sample < 3_000; sample += 1) heard = detector.push(0.004 + 0.003 * Math.sin(sample)) || heard
    expect(heard).toBe(false)
  })

  it('hears speech after about a quarter of a second of it', () => {
    const detector = new SpeechDetector()
    const results = Array.from({ length: 12 }, () => detector.push(0.08))
    expect(results.indexOf(true)).toBe(7)
    expect(results.slice(7).every(Boolean)).toBe(true)
  })

  it('does not take one click on the desk for a voice, but does take speech with pauses in it', () => {
    const detector = new SpeechDetector()
    expect(detector.push(0.4)).toBe(false)
    for (let quiet = 0; quiet < 40; quiet += 1) expect(detector.push(0.003)).toBe(false)
    const pattern = [0.05, 0.05, 0.003, 0.06, 0.003, 0.05, 0.07, 0.003, 0.05, 0.05]
    expect(pattern.map((level) => detector.push(level)).at(-1)).toBe(true)
  })

  it('counts a level exactly at the threshold', () => {
    const detector = new SpeechDetector()
    let heard = false
    for (let sample = 0; sample < 8; sample += 1) heard = detector.push(SPEECH_RMS_THRESHOLD)
    expect(heard).toBe(true)
  })
})

describe('the level meter', () => {
  it('stays empty in a quiet room and fills up for a speaking voice', () => {
    expect(meterLevel(0)).toBe(0)
    expect(meterLevel(0.003)).toBe(0)
    expect(meterLevel(SPEECH_RMS_THRESHOLD)).toBeGreaterThan(0.3)
    expect(meterLevel(0.1)).toBeGreaterThan(0.9)
  })

  it('never goes past full or below empty, and only ever rises with the sound', () => {
    let previous = -1
    for (let rms = -0.1; rms <= 1.5; rms += 0.01) {
      const level = meterLevel(rms)
      expect(level).toBeGreaterThanOrEqual(0)
      expect(level).toBeLessThanOrEqual(1)
      expect(level).toBeGreaterThanOrEqual(previous)
      previous = level
    }
  })
})
