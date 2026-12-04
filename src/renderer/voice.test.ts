// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'

describe('MICROPHONE_CONSTRAINTS', () => {
  it('disables browser autoGainControl to prevent noise pumping during pauses', async () => {
    vi.stubGlobal('AudioContext', vi.fn().mockImplementation(() => ({
      createGain: () => ({ gain: { value: 0 }, connect: vi.fn() }),
      createBuffer: () => ({ copyToChannel: vi.fn() }),
      createBufferSource: () => ({ connect: vi.fn(), start: vi.fn(), stop: vi.fn(), buffer: null }),
      decodeAudioData: vi.fn().mockResolvedValue({}),
      destination: {}
    })))
    vi.stubGlobal('Audio', vi.fn().mockImplementation(() => ({
      autoplay: true,
      muted: false
    })))
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue({})
      }
    })
    vi.stubGlobal('window', {
      wiserVoice: {
        reportVoiceLevel: vi.fn(),
        reportVoiceStatus: vi.fn(),
        reportDictation: vi.fn(),
        onVoiceCommand: vi.fn()
      }
    })

    const { MICROPHONE_CONSTRAINTS } = await import('./voice')

    expect(MICROPHONE_CONSTRAINTS.autoGainControl).toBe(false)
    expect(MICROPHONE_CONSTRAINTS.noiseSuppression).toBe(true)
    expect(MICROPHONE_CONSTRAINTS.echoCancellation).toBe(false)
  })
})
