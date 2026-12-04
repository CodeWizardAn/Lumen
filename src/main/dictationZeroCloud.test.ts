import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { DictationTokens } from './dictationTokens'
import { DictationController } from './dictationController'
import { WhisperServerDaemon } from './whisperServerDaemon'
import { defaultWhisperModelManager } from './whisperModelManager'
import * as wiserServer from './wiserServer'
import * as localWhisper from './localWhisper'

describe('F7: Strict On-Device Zero-Cloud Enforcement', () => {
  describe('DictationTokens Zero-Cloud Isolation', () => {
    it('prepare() is a no-op and never calls mintDictationToken in zero-cloud mode', () => {
      const mintSpy = vi.spyOn(wiserServer, 'mintDictationToken')
      const tokens = new DictationTokens('test-device-id', () => {}, () => true)

      tokens.prepare()
      expect(mintSpy).not.toHaveBeenCalled()
      mintSpy.mockRestore()
    })

    it('take() immediately returns { engine: "phrases" } without calling mintDictationToken', async () => {
      const mintSpy = vi.spyOn(wiserServer, 'mintDictationToken')
      const tokens = new DictationTokens('test-device-id', () => {}, () => true)

      const result = await tokens.take()
      expect(result).toEqual({ engine: 'phrases', onDevice: true })
      expect(mintSpy).not.toHaveBeenCalled()
      mintSpy.mockRestore()
    })

    it('allows cloud token minting when enforceZeroCloud is explicitly false', async () => {
      const mockToken = { engine: 'realtime' as const, token: 'fake-token' }
      const mintSpy = vi.spyOn(wiserServer, 'mintDictationToken').mockResolvedValue(mockToken as any)
      const tokens = new DictationTokens('test-device-id', () => {}, () => false)

      const result = await tokens.take()
      expect(result).toEqual(mockToken)
      expect(mintSpy).toHaveBeenCalled()
      mintSpy.mockRestore()
    })
  })

  describe('DictationController.transcribeRecording Zero-Cloud Isolation', () => {
    let mockTypist: any
    let mockShowContent: any
    let mockShowError: any
    let mockSendToVoiceWindow: any
    let mockShowCard: any
    let mockOnDictated: any

    beforeEach(() => {
      mockTypist = {
        enqueuePaste: vi.fn(),
        typeDirectly: vi.fn()
      }
      mockShowContent = vi.fn()
      mockShowError = vi.fn()
      mockSendToVoiceWindow = vi.fn()
      mockShowCard = vi.fn()
      mockOnDictated = vi.fn()
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('transcribes via local model and NEVER calls transcribeDictation when enforceZeroCloud is true', async () => {
      const cloudSpy = vi.spyOn(wiserServer, 'transcribeDictation')
      vi.spyOn(defaultWhisperModelManager, 'getBestReadyModel').mockReturnValue('large-v3-turbo')
      vi.spyOn(localWhisper, 'transcribeAudio').mockResolvedValue({
        text: 'hello from local zero offline whisper',
        rawText: 'hello from local zero offline whisper',
        durationMs: 120
      })

      const controller = new DictationController(
        'device-123',
        mockShowContent,
        mockShowError,
        mockSendToVoiceWindow,
        mockTypist,
        () => {},
        async () => ({ kind: 'editable' } as any),
        mockShowCard,
        mockOnDictated,
        async () => null,
        () => 'as-spoken',
        async () => null,
        async () => null,
        () => undefined,
        undefined as any,
        () => true // dictation on this Mac
      )

      await (controller as any).transcribeRecording(
        { audio: new ArrayBuffer(200), mimeType: 'audio/wav' },
        null
      )

      expect(cloudSpy).not.toHaveBeenCalled()
      expect(mockShowError).not.toHaveBeenCalled()
      await vi.waitFor(() => {
        expect(mockTypist.enqueuePaste).toHaveBeenCalledWith(
          expect.stringContaining('hello from local zero offline whisper'),
          expect.anything()
        )
      })
    })

    it('shows "Local model not ready. Check Settings" without calling cloud when model is missing', async () => {
      const cloudSpy = vi.spyOn(wiserServer, 'transcribeDictation')
      vi.spyOn(defaultWhisperModelManager, 'getBestReadyModel').mockReturnValue(null)

      const controller = new DictationController(
        'device-123',
        mockShowContent,
        mockShowError,
        mockSendToVoiceWindow,
        mockTypist,
        () => {},
        async () => ({ kind: 'editable' } as any),
        mockShowCard,
        mockOnDictated,
        async () => null,
        () => 'as-spoken',
        async () => null,
        async () => null,
        () => undefined,
        undefined as any,
        () => true // dictation on this Mac
      )

      await (controller as any).transcribeRecording(
        { audio: new ArrayBuffer(200), mimeType: 'audio/wav' },
        null
      )

      expect(cloudSpy).not.toHaveBeenCalled()
      expect(mockShowError).toHaveBeenCalledWith('Local model not ready. Check Settings')
      expect(mockTypist.enqueuePaste).not.toHaveBeenCalled()
    })

    it('shows "Couldn\'t transcribe audio locally" without calling cloud when local inference throws', async () => {
      const cloudSpy = vi.spyOn(wiserServer, 'transcribeDictation')
      vi.spyOn(defaultWhisperModelManager, 'getBestReadyModel').mockReturnValue('distil-large-v3')
      vi.spyOn(localWhisper, 'transcribeAudio').mockRejectedValue(new Error('CLI process segfault'))

      const controller = new DictationController(
        'device-123',
        mockShowContent,
        mockShowError,
        mockSendToVoiceWindow,
        mockTypist,
        () => {},
        async () => ({ kind: 'editable' } as any),
        mockShowCard,
        mockOnDictated,
        async () => null,
        () => 'as-spoken',
        async () => null,
        async () => null,
        () => undefined,
        undefined as any,
        () => true // dictation on this Mac
      )

      await (controller as any).transcribeRecording(
        { audio: new ArrayBuffer(200), mimeType: 'audio/wav' },
        null
      )

      expect(cloudSpy).not.toHaveBeenCalled()
      expect(mockShowError).toHaveBeenCalledWith("Couldn't transcribe audio locally")
      expect(mockTypist.enqueuePaste).not.toHaveBeenCalled()
    })
  })

  describe('WhisperServerDaemon Zero-Cloud Isolation', () => {
    it('blocks cloudFallbackHandler and re-throws when enforceZeroCloud is true', async () => {
      const daemon = new WhisperServerDaemon({ enforceZeroCloud: true, port: 65520 })
      daemon.setRunning(true)
      daemon.setReady(true)

      let cloudCalled = false
      daemon.setCloudFallback(async () => {
        cloudCalled = true
        return { text: 'from cloud', durationMs: 100 }
      })

      vi.spyOn(localWhisper, 'transcribeAudio').mockRejectedValue(new Error('Local whisper failure'))

      await expect(daemon.transcribe(Buffer.alloc(200))).rejects.toThrow('Local whisper failure')
      expect(cloudCalled).toBe(false)
    })

    it('invokes cloudFallbackHandler when enforceZeroCloud is false and CLI fails', async () => {
      const daemon = new WhisperServerDaemon({ enforceZeroCloud: false, port: 65521 })
      daemon.setRunning(true)
      daemon.setReady(true)

      let cloudCalled = false
      daemon.setCloudFallback(async () => {
        cloudCalled = true
        return { text: 'from cloud fallback', durationMs: 100 }
      })

      vi.spyOn(localWhisper, 'transcribeAudio').mockRejectedValue(new Error('Local whisper failure'))

      const res = await daemon.transcribe(Buffer.alloc(200))
      expect(cloudCalled).toBe(true)
      expect(res.text).toBe('from cloud fallback')
    })
  })
})
