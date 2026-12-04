import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'
import {
  DownloadProgressEvent,
  DownloadStatusEvent,
  canonicalModelName,
  MODEL_FALLBACK_ORDER,
  normalizeModelFileName,
  resolveWhisperModel,
  getWhisperCoreMLPath,
  isWhisperCoreMLReady,
  getBestReadyWhisperModel,
  WHISPER_MODELS,
  WhisperModelManager,
  type ModelMetadata,
  type WhisperModelName
} from './whisperModelManager'

describe('whisperModelManager', () => {
  let testDir: string
  const testSampleData = Buffer.from('test-ggml-model-binary-data-for-whisper')
  const testSampleSha256 = createHash('sha256').update(testSampleData).digest('hex')

  const mockModels: Record<string, ModelMetadata> = {
    tiny: {
      name: 'tiny' as WhisperModelName,
      fileName: 'ggml-tiny.bin',
      sha256: testSampleSha256,
      sizeBytes: testSampleData.length,
      url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin'
    },
    base: {
      name: 'base' as WhisperModelName,
      fileName: 'ggml-base.bin',
      sha256: testSampleSha256,
      sizeBytes: testSampleData.length,
      url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin'
    },
    small: {
      name: 'small' as WhisperModelName,
      fileName: 'ggml-small.bin',
      sha256: testSampleSha256,
      sizeBytes: testSampleData.length,
      url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin'
    }
  }

  beforeEach(() => {
    testDir = join(os.tmpdir(), `whisper-test-${Date.now()}-${Math.random().toString(36).slice(2)}`)
    mkdirSync(testDir, { recursive: true })
  })

  afterEach(() => {
    try {
      if (existsSync(testDir)) {
        rmSync(testDir, { recursive: true, force: true })
      }
    } catch {}
  })

  describe('normalizeModelFileName', () => {
    it('normalizes bare model names to ggml-<name>.bin', () => {
      expect(normalizeModelFileName('tiny')).toBe('ggml-tiny.bin')
      expect(normalizeModelFileName('base')).toBe('ggml-base.bin')
      expect(normalizeModelFileName('small')).toBe('ggml-small.bin')
      expect(normalizeModelFileName('large-v3-turbo')).toBe('ggml-large-v3-turbo-q8_0.bin')
      expect(normalizeModelFileName('distil-large-v3')).toBe('ggml-distil-large-v3.bin')
    })

    it('preserves names that already have .bin extension', () => {
      expect(normalizeModelFileName('ggml-tiny.bin')).toBe('ggml-tiny.bin')
      expect(normalizeModelFileName('custom-model.bin')).toBe('custom-model.bin')
    })

    it('adds .bin to ggml- prefixes without extension', () => {
      expect(normalizeModelFileName('ggml-base')).toBe('ggml-base.bin')
    })
  })

  describe('WHISPER_MODELS constant', () => {
    it('contains metadata for tiny, base, small, large-v3-turbo, and distil-large-v3 models', () => {
      expect(WHISPER_MODELS.tiny).toBeDefined()
      expect(WHISPER_MODELS.base).toBeDefined()
      expect(WHISPER_MODELS.small).toBeDefined()
      expect(WHISPER_MODELS['large-v3-turbo']).toBeDefined()
      expect(WHISPER_MODELS['distil-large-v3']).toBeDefined()

      expect(WHISPER_MODELS.tiny.fileName).toBe('ggml-tiny.bin')
      expect(WHISPER_MODELS.base.fileName).toBe('ggml-base.bin')
      expect(WHISPER_MODELS.small.fileName).toBe('ggml-small.bin')
      expect(WHISPER_MODELS['large-v3-turbo'].fileName).toBe('ggml-large-v3-turbo-q8_0.bin')
      expect(WHISPER_MODELS['distil-large-v3'].fileName).toBe('ggml-distil-large-v3.bin')

      expect(WHISPER_MODELS.tiny.sha256).toHaveLength(64)
      expect(WHISPER_MODELS.base.sha256).toHaveLength(64)
      expect(WHISPER_MODELS.small.sha256).toHaveLength(64)
      expect(WHISPER_MODELS['large-v3-turbo'].sha256).toBe(
        '317eb69c11673c9de1e1f0d459b253999804ec71ac4c23c17ecf5fbe24e259a1'
      )
      expect(WHISPER_MODELS['distil-large-v3'].sha256).toBe(
        '2883a11b90fb10ed592d826edeaee7d2929bf1ab985109fe9e1e7b4d2b69a298'
      )
    })
  })

  describe('model path and ready detection', () => {
    it('returns null and false when model file does not exist', () => {
      const manager = new WhisperModelManager({ modelsDir: testDir, models: mockModels })
      expect(manager.getModelPath('tiny')).toBeNull()
      expect(manager.isModelReady('tiny')).toBe(false)
    })

    it('returns null and false when model file is empty (0 bytes)', () => {
      const manager = new WhisperModelManager({ modelsDir: testDir, models: mockModels })
      const filePath = join(testDir, 'ggml-tiny.bin')
      writeFileSync(filePath, Buffer.alloc(0))

      expect(manager.getModelPath('tiny')).toBeNull()
      expect(manager.isModelReady('tiny')).toBe(false)
    })

    it('returns model path and true when model file exists and is non-empty', () => {
      const manager = new WhisperModelManager({ modelsDir: testDir, models: mockModels })
      const filePath = join(testDir, 'ggml-tiny.bin')
      writeFileSync(filePath, testSampleData)

      expect(manager.getModelPath('tiny')).toBe(filePath)
      expect(manager.isModelReady('tiny')).toBe(true)
    })
  })

  describe('verifyModelChecksum', () => {
    it('returns true when model file matches expected sha256', async () => {
      const manager = new WhisperModelManager({ modelsDir: testDir, models: mockModels })
      const filePath = join(testDir, 'ggml-tiny.bin')
      writeFileSync(filePath, testSampleData)

      const verified = await manager.verifyModelChecksum('tiny')
      expect(verified).toBe(true)
    })

    it('returns false when model file is corrupt (mismatched sha256)', async () => {
      const manager = new WhisperModelManager({ modelsDir: testDir, models: mockModels })
      const filePath = join(testDir, 'ggml-tiny.bin')
      writeFileSync(filePath, Buffer.from('corrupted data'))

      const verified = await manager.verifyModelChecksum('tiny')
      expect(verified).toBe(false)
    })

    it('returns false when model file is missing', async () => {
      const manager = new WhisperModelManager({ modelsDir: testDir, models: mockModels })
      const verified = await manager.verifyModelChecksum('tiny')
      expect(verified).toBe(false)
    })
  })

  describe('ensureModel', () => {
    it('immediately returns existing path without calling fetch if model is already ready', async () => {
      const fetchSpy = vi.fn()
      const manager = new WhisperModelManager({
        modelsDir: testDir,
        models: mockModels,
        fetchImpl: fetchSpy as unknown as typeof fetch
      })

      const targetPath = join(testDir, 'ggml-base.bin')
      writeFileSync(targetPath, testSampleData)

      const result = await manager.ensureModel('base')
      expect(result).toBe(targetPath)
      expect(fetchSpy).not.toHaveBeenCalled()
    })

    it('downloads model, emits progress events, verifies hash, and returns path', async () => {
      // Chunked response stream
      const chunk1 = testSampleData.subarray(0, 10)
      const chunk2 = testSampleData.subarray(10)

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(chunk1)
          controller.enqueue(chunk2)
          controller.close()
        }
      })

      const mockFetch = vi.fn().mockResolvedValue(
        new Response(stream, {
          status: 200,
          headers: {
            'content-length': String(testSampleData.length)
          }
        })
      )

      const manager = new WhisperModelManager({
        modelsDir: testDir,
        models: mockModels,
        fetchImpl: mockFetch as unknown as typeof fetch
      })

      const progressEvents: DownloadProgressEvent[] = []
      const statusEvents: DownloadStatusEvent[] = []
      let startCalled = false
      let completeCalled = false

      manager.on('progress', (e) => progressEvents.push(e))
      manager.on('status', (e) => statusEvents.push(e))
      manager.on('download-start', () => { startCalled = true })
      manager.on('download-complete', () => { completeCalled = true })

      const callbackProgress: DownloadProgressEvent[] = []
      const targetPath = await manager.ensureModel('tiny', (p) => callbackProgress.push(p))

      expect(targetPath).toBe(join(testDir, 'ggml-tiny.bin'))
      expect(existsSync(targetPath)).toBe(true)
      expect(readFileSync(targetPath)).toEqual(testSampleData)

      expect(startCalled).toBe(true)
      expect(completeCalled).toBe(true)
      expect(progressEvents.length).toBeGreaterThan(0)
      expect(callbackProgress.length).toBeGreaterThan(0)

      // Final progress percentage should be 100%
      const lastProgress = progressEvents[progressEvents.length - 1]
      expect(lastProgress.percentage).toBe(100)
      expect(lastProgress.bytesDownloaded).toBe(testSampleData.length)

      // Status should have gone through downloading -> verifying -> ready
      const statuses = statusEvents.map((s) => s.status)
      expect(statuses).toContain('downloading')
      expect(statuses).toContain('verifying')
      expect(statuses).toContain('ready')
    })

    it('deduplicates concurrent calls to ensureModel for the same model', async () => {
      let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controllerRef = controller
        }
      })

      const mockFetch = vi.fn().mockResolvedValue(
        new Response(stream, {
          status: 200,
          headers: { 'content-length': String(testSampleData.length) }
        })
      )

      const manager = new WhisperModelManager({
        modelsDir: testDir,
        models: mockModels,
        fetchImpl: mockFetch as unknown as typeof fetch
      })

      const p1 = manager.ensureModel('tiny')
      const p2 = manager.ensureModel('tiny')

      // Push data and close
      controllerRef!.enqueue(testSampleData)
      controllerRef!.close()

      const [res1, res2] = await Promise.all([p1, p2])
      expect(res1).toBe(res2)
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it('rejects and cleans up temp files when fetch returns an HTTP error', async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        new Response('Not Found', { status: 404, statusText: 'Not Found' })
      )

      const manager = new WhisperModelManager({
        modelsDir: testDir,
        models: mockModels,
        fetchImpl: mockFetch as unknown as typeof fetch
      })

      let errorEvent: any = null
      manager.on('download-error', (e) => { errorEvent = e })

      await expect(manager.ensureModel('tiny')).rejects.toThrow('Download failed: HTTP 404 Not Found')
      expect(errorEvent).toBeDefined()
      expect(existsSync(join(testDir, 'ggml-tiny.bin'))).toBe(false)
    })

    it('rejects, removes temp file, and emits error when SHA-256 verification fails', async () => {
      const corruptedData = Buffer.from('wrong data entirely')
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(corruptedData)
          controller.close()
        }
      })

      const mockFetch = vi.fn().mockResolvedValue(
        new Response(stream, {
          status: 200,
          headers: { 'content-length': String(corruptedData.length) }
        })
      )

      const manager = new WhisperModelManager({
        modelsDir: testDir,
        models: mockModels, // expects testSampleSha256
        fetchImpl: mockFetch as unknown as typeof fetch
      })

      let errorEvent: any = null
      manager.on('download-error', (e) => { errorEvent = e })

      await expect(manager.ensureModel('tiny')).rejects.toThrow(/SHA-256 verification failed/)
      expect(errorEvent).toBeDefined()
      expect(existsSync(join(testDir, 'ggml-tiny.bin'))).toBe(false)
    })

    it('throws when requested model is unknown', async () => {
      const manager = new WhisperModelManager({ modelsDir: testDir, models: mockModels })
      await expect(manager.ensureModel('non-existent' as any)).rejects.toThrow(/Unknown whisper model/)
    })
  })

  describe('canonicalModelName & MODEL_FALLBACK_ORDER', () => {
    it('canonicalizes large-v3-turbo-q8_0 to large-v3-turbo', () => {
      expect(canonicalModelName('large-v3-turbo-q8_0')).toBe('large-v3-turbo')
      expect(canonicalModelName('large-v3-turbo')).toBe('large-v3-turbo')
      expect(canonicalModelName('distil-large-v3')).toBe('distil-large-v3')
      expect(canonicalModelName('base')).toBe('base')
      expect(canonicalModelName('tiny')).toBe('tiny')
    })

    it('defines canonical fallback order starting with large-v3-turbo and distil-large-v3', () => {
      expect(MODEL_FALLBACK_ORDER).toEqual(['large-v3-turbo', 'distil-large-v3', 'base', 'tiny'])
    })
  })

  describe('CoreML encoder bundle management', () => {
    it('computes correct CoreML encoder bundle names without quantization suffixes', () => {
      const manager = new WhisperModelManager({ modelsDir: testDir })
      expect(manager.getCoreMLModelName('large-v3-turbo')).toBe('ggml-large-v3-turbo-encoder.mlmodelc')
      expect(manager.getCoreMLModelName('large-v3-turbo-q8_0')).toBe('ggml-large-v3-turbo-encoder.mlmodelc')
      expect(manager.getCoreMLModelName('distil-large-v3')).toBe('ggml-distil-large-v3-encoder.mlmodelc')
      expect(manager.getCoreMLModelName('base')).toBe('ggml-base-encoder.mlmodelc')
      expect(manager.getCoreMLModelName('tiny')).toBe('ggml-tiny-encoder.mlmodelc')
    })

    it('detects CoreML availability and handles enable/disable toggling', () => {
      const manager = new WhisperModelManager({ modelsDir: testDir })
      const activePath = manager.getCoreMLPath('large-v3-turbo')
      const disabledPath = `${activePath}.disabled`

      expect(manager.isCoreMLReady('large-v3-turbo')).toBe(false)
      expect(manager.isCoreMLDisabled('large-v3-turbo')).toBe(false)

      // Create disabled folder
      mkdirSync(disabledPath, { recursive: true })
      expect(manager.isCoreMLReady('large-v3-turbo')).toBe(false)
      expect(manager.isCoreMLDisabled('large-v3-turbo')).toBe(true)

      // Enable it
      expect(manager.enableCoreML('large-v3-turbo')).toBe(true)
      expect(manager.isCoreMLReady('large-v3-turbo')).toBe(true)
      expect(manager.isCoreMLDisabled('large-v3-turbo')).toBe(false)
      expect(existsSync(activePath)).toBe(true)
      expect(existsSync(disabledPath)).toBe(false)

      // Disable it
      expect(manager.disableCoreML('large-v3-turbo')).toBe(true)
      expect(manager.isCoreMLReady('large-v3-turbo')).toBe(false)
      expect(manager.isCoreMLDisabled('large-v3-turbo')).toBe(true)
      expect(existsSync(activePath)).toBe(false)
      expect(existsSync(disabledPath)).toBe(true)
    })

    it('reports acceleration capabilities accurately', () => {
      const manager = new WhisperModelManager({ modelsDir: testDir })
      const caps = manager.getAccelerationCapabilities('large-v3-turbo')
      expect(caps.modelName).toBe('large-v3-turbo')
      expect(caps.coreMlPath).toContain('ggml-large-v3-turbo-encoder.mlmodelc')
      expect(typeof caps.metalGpuSupported).toBe('boolean')
      expect(typeof caps.flashAttentionSupported).toBe('boolean')
    })
  })

  describe('resolveModel and fallback hierarchy', () => {
    it('resolves preferredModel if it exists on disk', () => {
      const manager = new WhisperModelManager({ modelsDir: testDir })
      const distilPath = join(testDir, 'ggml-distil-large-v3.bin')
      writeFileSync(distilPath, 'model-data')

      const resolved = manager.resolveModel('distil-large-v3')
      expect(resolved).not.toBeNull()
      expect(resolved?.modelName).toBe('distil-large-v3')
      expect(resolved?.path).toBe(distilPath)
    })

    it('falls back through hierarchy: distil-large-v3 when large-v3-turbo is missing', () => {
      const manager = new WhisperModelManager({ modelsDir: testDir })
      const distilPath = join(testDir, 'ggml-distil-large-v3.bin')
      writeFileSync(distilPath, 'model-data')

      // Preferred model large-v3-turbo not on disk
      const resolved = manager.resolveModel('large-v3-turbo')
      expect(resolved).not.toBeNull()
      expect(resolved?.modelName).toBe('distil-large-v3')
      expect(resolved?.path).toBe(distilPath)
    })

    it('falls back to base when large-v3-turbo and distil-large-v3 are missing', () => {
      const manager = new WhisperModelManager({ modelsDir: testDir })
      const basePath = join(testDir, 'ggml-base.bin')
      writeFileSync(basePath, 'model-data')

      const resolved = manager.resolveModel()
      expect(resolved).not.toBeNull()
      expect(resolved?.modelName).toBe('base')
      expect(resolved?.path).toBe(basePath)
      expect(manager.getBestReadyModel()).toBe('base')
    })

    it('returns null when no candidate models exist on disk', () => {
      const manager = new WhisperModelManager({ modelsDir: testDir })
      expect(manager.resolveModel()).toBeNull()
      expect(manager.getBestReadyModel()).toBeNull()
    })

    it('exported helper functions resolve against default WhisperModelManager instance', () => {
      expect(getWhisperCoreMLPath('large-v3-turbo')).toContain('ggml-large-v3-turbo-encoder.mlmodelc')
      expect(typeof isWhisperCoreMLReady('large-v3-turbo')).toBe('boolean')
      const best = getBestReadyWhisperModel()
      expect(best === null || typeof best === 'string').toBe(true)
      const res = resolveWhisperModel()
      expect(res === null || (res && typeof res.path === 'string')).toBe(true)
    })
  })
})
