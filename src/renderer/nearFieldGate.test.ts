import { describe, it, expect } from 'vitest'
import { NearFieldGate, NEAR_FIELD_RANGE } from './nearFieldGate'
import { SileroVadDetector, VAD_FRAME_SAMPLES, SAMPLE_RATE } from './speechDetection'

/** A vowel at a given loudness: harmonics inside the speech band, so every acoustic test says voice. */
function vowel(frames: number, gain: number): Float32Array[] {
  const harmonics = [
    [150, 1.0],
    [300, 0.8],
    [600, 0.5],
    [1200, 0.3],
    [2400, 0.15]
  ] as const
  const out: Float32Array[] = []
  let sample = 0
  for (let f = 0; f < frames; f += 1) {
    const frame = new Float32Array(VAD_FRAME_SAMPLES)
    for (let i = 0; i < VAD_FRAME_SAMPLES; i += 1, sample += 1) {
      const t = sample / SAMPLE_RATE
      let sum = 0
      for (const [hz, weight] of harmonics) sum += weight * Math.sin(2 * Math.PI * hz * t)
      frame[i] = gain * sum
    }
    out.push(frame)
  }
  return out
}

function silence(frames: number): Float32Array[] {
  return Array.from({ length: frames }, () => new Float32Array(VAD_FRAME_SAMPLES))
}

/** How many of these frames the detector counted as this speaker's speech. */
function speechFrames(detector: SileroVadDetector, frames: Float32Array[]): number {
  let count = 0
  for (const frame of frames) {
    if (detector.processFrame(frame).isSpeech) count += 1
  }
  return count
}

describe('telling the speaker apart from the room', () => {
  it('stays open until there is a near voice to measure against, so a quiet room is no harder to talk into', () => {
    const gate = new NearFieldGate()
    expect(gate.established).toBe(false)
    // The first voice heard is the one that pressed the key, however loud it happens to be.
    expect(gate.admit(0.02, true)).toBe(true)
  })

  it('admits every syllable of one voice, including the quiet ones', () => {
    const gate = new NearFieldGate()
    for (let i = 0; i < 40; i += 1) gate.admit(0.2, true, true)
    expect(gate.established).toBe(true)
    // A trailing syllable several times quieter than the loudest one is still this speaker.
    expect(gate.admit(0.2 / 6, true, true)).toBe(true)
  })

  it('turns away a voice far enough away to be somebody else', () => {
    const gate = new NearFieldGate()
    for (let i = 0; i < 40; i += 1) gate.admit(0.2, true, true)
    const far = 0.2 / (NEAR_FIELD_RANGE * 2)
    expect(gate.admit(far, true)).toBe(false)
    expect(gate.report().farVoiceFrames).toBe(1)
  })

  it('measures a noisy room as noisy, because the frames it turns away are the room', () => {
    const gate = new NearFieldGate({ roomLevel: 0.001 })
    const quiet = gate.roomLevel
    // Chatter nobody admitted: every rejected frame is a reading of the room.
    for (let i = 0; i < 200; i += 1) gate.admit(0.03, false)
    expect(gate.roomLevel).toBeGreaterThan(quiet * 5)
  })

  it('never lets the speaker raise the floor above their own voice', () => {
    const gate = new NearFieldGate()
    const before = gate.roomLevel
    // A long loud sentence, all of it admitted.
    for (let i = 0; i < 600; i += 1) gate.admit(0.3, true, true)
    expect(gate.roomLevel).toBeLessThanOrEqual(before)
    expect(gate.admit(0.3, true, true)).toBe(true)
  })

  it('follows the speaker when they move closer or further away', () => {
    const gate = new NearFieldGate()
    for (let i = 0; i < 40; i += 1) gate.admit(0.3, true, true)
    // Leaning back: starting a phrase quieter than the gate's range at first, so it is refused.
    const quieter = 0.3 / (NEAR_FIELD_RANGE * 1.5)
    expect(gate.admit(quieter, true)).toBe(false)
    // Said again at that distance, the near level comes down and finds them.
    for (let i = 0; i < 400; i += 1) gate.admit(0.3 / 4, true, true)
    expect(gate.admit(quieter, true)).toBe(true)
  })

  it('keeps the speaker\'s own soft syllables in the middle of a phrase, even in a silent room', () => {
    const gate = new NearFieldGate({ roomLevel: 0 })
    for (let i = 0; i < 40; i += 1) gate.admit(0.3, true, true)
    const softSyllable = 0.3 / (NEAR_FIELD_RANGE * 3)
    expect(gate.admit(softSyllable, true, true)).toBe(true)
    // The same level starting a new phrase is someone further away.
    expect(gate.admit(softSyllable, true)).toBe(false)
  })

  it('forgets the speaker on reset but keeps what it learned about the room', () => {
    const gate = new NearFieldGate({ roomLevel: 0.001 })
    for (let i = 0; i < 200; i += 1) gate.admit(0.03, false)
    const room = gate.roomLevel
    for (let i = 0; i < 40; i += 1) gate.admit(0.3, true, true)
    gate.reset()
    expect(gate.nearLevel).toBe(0)
    expect(gate.roomLevel).toBeCloseTo(room, 5)
  })
})

describe('dictating in a room full of people', () => {
  it('hears the person holding the microphone and not the table next to them', () => {
    const detector = new SileroVadDetector()
    const near = vowel(40, 0.5)
    const far = vowel(40, 0.5 / (NEAR_FIELD_RANGE * 2))

    // The speaker talks, so the detector learns what they sound like.
    const mine = speechFrames(detector, near)
    expect(mine).toBeGreaterThan(30)

    // Then they stop and the room carries on without them.
    speechFrames(detector, silence(20))
    const theirs = speechFrames(detector, far)
    expect(theirs).toBe(0)
    expect(detector.report().farVoiceFrames).toBeGreaterThan(0)
  })

  it('still hears a quiet speaker when the room is quiet too', () => {
    const detector = new SileroVadDetector()
    // Nobody loud has been heard, so nothing is rejected for being far away.
    expect(speechFrames(detector, vowel(40, 0.03))).toBeGreaterThan(30)
  })

  it('does not cut the speaker off when somebody nearby interrupts', () => {
    const detector = new SileroVadDetector()
    speechFrames(detector, vowel(30, 0.5))
    // Chatter arrives in the middle of the sentence and the speaker keeps going.
    speechFrames(detector, vowel(5, 0.5 / (NEAR_FIELD_RANGE * 2)))
    expect(speechFrames(detector, vowel(30, 0.5))).toBeGreaterThan(25)
  })
})
