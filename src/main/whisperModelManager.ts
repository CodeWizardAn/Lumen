import { EventEmitter } from 'node:events'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

export type WhisperModelName =
  | 'tiny'
  | 'base'
  | 'small'
  | 'large-v3-turbo'
  | 'large-v3-turbo-q8_0'
  | 'distil-large-v3'

export const MODEL_FALLBACK_ORDER: WhisperModelName[] = [
  'large-v3-turbo',
  'distil-large-v3',
  'base',
  'tiny'
]

export function canonicalModelName(name: string): WhisperModelName {
  if (name === 'large-v3-turbo-q8_0') return 'large-v3-turbo'
  return name as WhisperModelName
}

export interface ModelMetadata {
  name: WhisperModelName
  fileName: string
  sha256: string
  sizeBytes: number
  url: string
}

/**
 * Voice activity detection, which decides what counts as speech before any of it is transcribed.
 * Not a speech model and not one of the above: it is small, there is only one, and dictation works
 * without it, losing only the protection against words being invented over silence.
 */
export const VAD_MODEL: Omit<ModelMetadata, 'name'> & { name: 'silero' } = {
  name: 'silero',
  fileName: 'ggml-silero-v5.1.2.bin',
  sha256: '29940d98d42b91fbd05ce489f3ecf7c72f0a42f027e4875919a28fb4c04ea2cf',
  sizeBytes: 885098,
  url: 'https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v5.1.2.bin'
}

export const WHISPER_MODELS: Record<WhisperModelName, ModelMetadata> = {
  tiny: {
    name: 'tiny',
    fileName: 'ggml-tiny.bin',
    sha256: 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21',
    sizeBytes: 77691713,
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin'
  },
  base: {
    name: 'base',
    fileName: 'ggml-base.bin',
    sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe',
    sizeBytes: 147951465,
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin'
  },
  small: {
    name: 'small',
    fileName: 'ggml-small.bin',
    sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b',
    sizeBytes: 487601967,
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin'
  },
  'large-v3-turbo': {
    name: 'large-v3-turbo',
    fileName: 'ggml-large-v3-turbo-q8_0.bin',
    sha256: '317eb69c11673c9de1e1f0d459b253999804ec71ac4c23c17ecf5fbe24e259a1',
    sizeBytes: 874188075,
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q8_0.bin'
  },
  'large-v3-turbo-q8_0': {
    name: 'large-v3-turbo-q8_0',
    fileName: 'ggml-large-v3-turbo-q8_0.bin',
    sha256: '317eb69c11673c9de1e1f0d459b253999804ec71ac4c23c17ecf5fbe24e259a1',
    sizeBytes: 874188075,
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q8_0.bin'
  },
  'distil-large-v3': {
    name: 'distil-large-v3',
    fileName: 'ggml-distil-large-v3.bin',
    sha256: '2883a11b90fb10ed592d826edeaee7d2929bf1ab985109fe9e1e7b4d2b69a298',
    sizeBytes: 1519521155,
    url: 'https://huggingface.co/distil-whisper/distil-large-v3-ggml/resolve/main/ggml-distil-large-v3.bin'
  }
}

export interface DownloadProgressEvent {
  modelName: WhisperModelName
  bytesDownloaded: number
  totalBytes: number
  percentage: number
}

export type DownloadStatus = 'idle' | 'downloading' | 'verifying' | 'ready' | 'error'

export interface DownloadStatusEvent {
  modelName: WhisperModelName
  status: DownloadStatus
  progress?: number
  error?: string
}

export interface WhisperModelManagerOptions {
  modelsDir?: string
  fetchImpl?: typeof fetch
  models?: Record<string, ModelMetadata>
  log?: (message: string) => void
}

function resolveDefaultModelsDir(): string {
  if (process.env.WISER_MODELS_DIR) {
    return process.env.WISER_MODELS_DIR
  }
  try {
    if (typeof app !== 'undefined' && app?.getPath) {
      return join(app.getPath('userData'), 'models')
    }
  } catch {
    // electron app may not be initialized
  }
  return join(process.cwd(), 'models')
}

export interface ModelAccelerationInfo {
  modelName: string
  modelPath: string | null
  coreMlPath: string
  coreMlAvailable: boolean
  coreMlDisabled: boolean
  metalGpuSupported: boolean
  flashAttentionSupported: boolean
}

export function normalizeModelFileName(modelName: string): string {
  if (modelName === 'large-v3-turbo' || modelName === 'large-v3-turbo-q8_0') return 'ggml-large-v3-turbo-q8_0.bin'
  if (modelName === 'distil-large-v3') return 'ggml-distil-large-v3.bin'
  if (modelName.endsWith('.bin')) return modelName
  if (modelName.startsWith('ggml-')) return `${modelName}.bin`
  return `ggml-${modelName}.bin`
}

export class WhisperModelManager extends EventEmitter {
  private modelsDir: string
  private fetchImpl: typeof fetch
  private models: Record<string, ModelMetadata>
  private log: (message: string) => void
  private activeDownloads = new Map<WhisperModelName, Promise<string>>()

  constructor(options: WhisperModelManagerOptions = {}) {
    super()
    this.modelsDir = options.modelsDir ?? resolveDefaultModelsDir()
    this.fetchImpl = options.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : (globalThis.fetch as typeof fetch))
    this.models = options.models ?? WHISPER_MODELS
    this.log = options.log ?? (() => {})
    this.ensureDirectory()
  }

  getModelMetadata(modelName: string): ModelMetadata | undefined {
    const canonical = canonicalModelName(modelName)
    return this.models[modelName] ?? this.models[canonical] ?? WHISPER_MODELS[modelName as WhisperModelName] ?? WHISPER_MODELS[canonical]
  }

  getModelsDir(): string {
    return this.modelsDir
  }

  setModelsDir(dir: string): void {
    this.modelsDir = dir
    this.ensureDirectory()
  }

  private ensureDirectory(): void {
    try {
      if (!existsSync(this.modelsDir)) {
        mkdirSync(this.modelsDir, { recursive: true })
      }
    } catch (err) {
      this.log(`Failed to create models directory ${this.modelsDir}: ${err}`)
    }
  }

  getModelFilePath(modelName: string): string {
    const canonical = canonicalModelName(modelName)
    if (canonical === 'large-v3-turbo') {
      const q8Path = join(this.modelsDir, 'ggml-large-v3-turbo-q8_0.bin')
      const f16Path = join(this.modelsDir, 'ggml-large-v3-turbo.bin')
      if (existsSync(f16Path) && !existsSync(q8Path)) return f16Path
      return q8Path
    }
    if (canonical === 'distil-large-v3') {
      return join(this.modelsDir, 'ggml-distil-large-v3.bin')
    }
    const fileName = normalizeModelFileName(modelName)
    return join(this.modelsDir, fileName)
  }

  isModelReady(modelName: string): boolean {
    return this.getModelPath(modelName) !== null
  }

  getModelPath(modelName: string): string | null {
    const filePath = this.getModelFilePath(modelName)
    try {
      if (existsSync(filePath)) {
        const stats = statSync(filePath)
        if (stats.size > 0) {
          return filePath
        }
      }
    } catch {
      // file stat failed
    }
    return null
  }

  /**
   * Computes the CoreML encoder bundle name following whisper.cpp convention:
   * Replaces .bin and removes quantization suffix -qx_x, appending -encoder.mlmodelc.
   */
  getCoreMLModelName(modelName: string): string {
    let baseName = normalizeModelFileName(modelName)
    if (baseName.endsWith('.bin')) {
      baseName = baseName.slice(0, -4)
    }
    // Match and strip -qx_x (e.g. -q8_0)
    baseName = baseName.replace(/-q\d+_\d+$/, '')
    return `${baseName}-encoder.mlmodelc`
  }

  getCoreMLPath(modelName: string): string {
    return join(this.modelsDir, this.getCoreMLModelName(modelName))
  }

  isCoreMLReady(modelName: string): boolean {
    const p = this.getCoreMLPath(modelName)
    try {
      if (existsSync(p)) {
        return statSync(p).isDirectory()
      }
    } catch {}
    return false
  }

  isCoreMLDisabled(modelName: string): boolean {
    const disabledPath = `${this.getCoreMLPath(modelName)}.disabled`
    try {
      if (existsSync(disabledPath)) {
        return statSync(disabledPath).isDirectory()
      }
    } catch {}
    return false
  }

  enableCoreML(modelName: string): boolean {
    const activePath = this.getCoreMLPath(modelName)
    const disabledPath = `${activePath}.disabled`
    try {
      if (existsSync(disabledPath) && !existsSync(activePath)) {
        renameSync(disabledPath, activePath)
        this.log(`Enabled CoreML encoder: ${activePath}`)
        return true
      }
    } catch (err) {
      this.log(`Failed to enable CoreML encoder: ${err}`)
    }
    return false
  }

  disableCoreML(modelName: string): boolean {
    const activePath = this.getCoreMLPath(modelName)
    const disabledPath = `${activePath}.disabled`
    try {
      if (existsSync(activePath)) {
        renameSync(activePath, disabledPath)
        this.log(`Disabled CoreML encoder: ${disabledPath}`)
        return true
      }
    } catch (err) {
      this.log(`Failed to disable CoreML encoder: ${err}`)
    }
    return false
  }

  getAccelerationCapabilities(modelName: string): ModelAccelerationInfo {
    const modelPath = this.getModelPath(modelName)
    const isDarwin = process.platform === 'darwin'
    return {
      modelName,
      modelPath,
      coreMlPath: this.getCoreMLPath(modelName),
      coreMlAvailable: this.isCoreMLReady(modelName),
      coreMlDisabled: this.isCoreMLDisabled(modelName),
      metalGpuSupported: isDarwin && (process.arch === 'arm64' || process.arch === 'x64'),
      flashAttentionSupported: isDarwin
    }
  }

  /**
   * Resolves model path using the canonical fallback hierarchy:
   * preferredModel -> large-v3-turbo -> distil-large-v3 -> base -> tiny
   */
  resolveModel(preferredModel?: string): { modelName: WhisperModelName; path: string } | null {
    const candidates: WhisperModelName[] = []
    if (preferredModel) {
      candidates.push(canonicalModelName(preferredModel))
    }
    for (const m of MODEL_FALLBACK_ORDER) {
      if (!candidates.includes(m)) {
        candidates.push(m)
      }
    }

    for (const candidate of candidates) {
      const p = this.getModelPath(candidate)
      if (p) {
        return { modelName: candidate, path: p }
      }
    }
    return null
  }

  getBestReadyModel(): WhisperModelName | null {
    const resolved = this.resolveModel()
    return resolved ? resolved.modelName : null
  }

  async verifyModelChecksum(modelName: WhisperModelName): Promise<boolean> {
    const metadata = this.getModelMetadata(modelName)
    if (!metadata) return false

    const filePath = this.getModelPath(modelName)
    if (!filePath) return false

    try {
      const hash = createHash('sha256')
      const stream = createReadStream(filePath)
      for await (const chunk of stream) {
        hash.update(chunk)
      }
      const actualHash = hash.digest('hex').toLowerCase()
      return actualHash === metadata.sha256.toLowerCase()
    } catch (err) {
      this.log(`Error verifying checksum for ${modelName}: ${err}`)
      return false
    }
  }

  async ensureModel(
    modelName: WhisperModelName,
    onProgress?: (progress: DownloadProgressEvent) => void
  ): Promise<string> {
    const canonical = canonicalModelName(modelName)
    const metadata = this.getModelMetadata(canonical)
    if (!metadata) {
      throw new Error(`Unknown whisper model: "${modelName}". Expected one of: tiny, base, small, large-v3-turbo, distil-large-v3`)
    }

    // Check if model is already ready on disk
    const existingPath = this.getModelPath(modelName)
    if (existingPath) {
      this.emit('status', {
        modelName,
        status: 'ready',
        progress: 100
      } satisfies DownloadStatusEvent)
      return existingPath
    }

    // Return in-flight download promise if already downloading
    const active = this.activeDownloads.get(modelName)
    if (active) {
      return active
    }

    const downloadPromise = this.performDownload(metadata, onProgress)
    this.activeDownloads.set(modelName, downloadPromise)

    try {
      return await downloadPromise
    } finally {
      this.activeDownloads.delete(modelName)
    }
  }

  private async performDownload(
    metadata: ModelMetadata,
    onProgress?: (progress: DownloadProgressEvent) => void
  ): Promise<string> {
    const { name: modelName, fileName, sha256: expectedHash, sizeBytes, url } = metadata
    this.ensureDirectory()

    const targetPath = join(this.modelsDir, fileName)
    const tempPath = join(this.modelsDir, `${fileName}.tmp.${Date.now()}.${Math.random().toString(36).slice(2)}`)

    this.log(`Starting download for whisper model ${modelName} from ${url}`)
    this.emit('download-start', { modelName, totalBytes: sizeBytes })
    this.emit('status', {
      modelName,
      status: 'downloading',
      progress: 0
    } satisfies DownloadStatusEvent)

    let writeStream: ReturnType<typeof createWriteStream> | null = null

    try {
      const response = await this.fetchImpl(url, {
        headers: { 'User-Agent': 'Wiser-Desktop/1.0' }
      })

      if (!response.ok) {
        throw new Error(`Download failed: HTTP ${response.status} ${response.statusText}`)
      }

      const contentLengthHeader = response.headers.get('content-length')
      const totalBytes = contentLengthHeader ? parseInt(contentLengthHeader, 10) || sizeBytes : sizeBytes

      if (!response.body) {
        throw new Error(`Download response has no body for model ${modelName}`)
      }

      writeStream = createWriteStream(tempPath)
      const hash = createHash('sha256')
      let bytesDownloaded = 0

      for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
        hash.update(chunk)
        bytesDownloaded += chunk.length

        if (!writeStream.write(chunk)) {
          await new Promise<void>((resolve) => writeStream!.once('drain', resolve))
        }

        const percentage = totalBytes > 0 ? Math.min(100, Math.round((bytesDownloaded / totalBytes) * 100)) : 0

        const progressEvent: DownloadProgressEvent = {
          modelName,
          bytesDownloaded,
          totalBytes,
          percentage
        }

        this.emit('progress', progressEvent)
        this.emit('status', {
          modelName,
          status: 'downloading',
          progress: percentage
        } satisfies DownloadStatusEvent)

        onProgress?.(progressEvent)
      }

      await new Promise<void>((resolve, reject) => {
        writeStream!.end((err?: Error | null) => (err ? reject(err) : resolve()))
      })
      writeStream = null

      // Verification phase
      this.emit('status', {
        modelName,
        status: 'verifying',
        progress: 100
      } satisfies DownloadStatusEvent)

      const actualHash = hash.digest('hex').toLowerCase()
      if (actualHash !== expectedHash.toLowerCase()) {
        try {
          rmSync(tempPath, { force: true })
        } catch {}
        const errorMsg = `SHA-256 verification failed for ${modelName}: expected ${expectedHash}, got ${actualHash}`
        const error = new Error(errorMsg)
        this.emit('download-error', { modelName, error })
        this.emit('status', {
          modelName,
          status: 'error',
          error: errorMsg
        } satisfies DownloadStatusEvent)
        throw error
      }

      // Rename temp file to target atomically
      renameSync(tempPath, targetPath)

      this.log(`Successfully downloaded and verified ${modelName} -> ${targetPath}`)
      this.emit('download-complete', { modelName, path: targetPath })
      this.emit('ready', { modelName, path: targetPath })
      this.emit('status', {
        modelName,
        status: 'ready',
        progress: 100
      } satisfies DownloadStatusEvent)

      return targetPath
    } catch (err) {
      if (writeStream) {
        try {
          writeStream.destroy()
        } catch {}
      }
      try {
        if (existsSync(tempPath)) {
          rmSync(tempPath, { force: true })
        }
      } catch {}

      const error = err instanceof Error ? err : new Error(String(err))
      this.log(`Failed downloading model ${modelName}: ${error.message}`)
      this.emit('download-error', { modelName, error })
      this.emit('status', {
        modelName,
        status: 'error',
        error: error.message
      } satisfies DownloadStatusEvent)
      throw error
    }
  }
}

export const defaultWhisperModelManager = new WhisperModelManager()

export function getWhisperModelPath(modelName: string): string | null {
  return defaultWhisperModelManager.getModelPath(modelName)
}

export function isWhisperModelReady(modelName: string): boolean {
  return defaultWhisperModelManager.isModelReady(modelName)
}

export function ensureWhisperModel(
  modelName: WhisperModelName,
  onProgress?: (progress: DownloadProgressEvent) => void
): Promise<string> {
  return defaultWhisperModelManager.ensureModel(modelName, onProgress)
}

export function resolveWhisperModel(preferredModel?: string): { modelName: WhisperModelName; path: string } | null {
  return defaultWhisperModelManager.resolveModel(preferredModel)
}

export function getWhisperCoreMLPath(modelName: string): string {
  return defaultWhisperModelManager.getCoreMLPath(modelName)
}

export function isWhisperCoreMLReady(modelName: string): boolean {
  return defaultWhisperModelManager.isCoreMLReady(modelName)
}

export function getBestReadyWhisperModel(): WhisperModelName | null {
  return defaultWhisperModelManager.getBestReadyModel()
}
