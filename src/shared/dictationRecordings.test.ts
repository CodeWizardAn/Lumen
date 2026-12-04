import { describe, expect, it } from 'vitest'
import { recordingToKeep } from './dictationRecordings'

const clip = { bytes: new Uint8Array([1, 2, 3]), mediaType: 'audio/webm', durationMs: 1_000 }

describe('recordingToKeep', () => {
  it('keeps no recording while the setting is off, which is the default', () => {
    expect(recordingToKeep('off', clip)).toBeUndefined()
  })

  it('hands the recording on only when they switched it on', () => {
    expect(recordingToKeep('on', clip)).toBe(clip)
  })

  it('has nothing to hand on when there was no recording', () => {
    expect(recordingToKeep('on', undefined)).toBeUndefined()
  })
})
