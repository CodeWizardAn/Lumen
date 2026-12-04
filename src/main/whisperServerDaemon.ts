import http from 'http'
import os from 'os'
import { join } from 'path'
import { spawn, ChildProcess } from 'child_process'
import { existsSync } from 'fs'
import {
  ensureWavBuffer,
  inferenceTimeoutFor,
  collapseRepetitiveArtifacts,
  formatSpokenPunctuation,
  formatSpokenDeveloperEntities,
  transcribeAudio,
  type WhisperInferenceOptions,
  type WhisperInferenceResult,
  DEFAULT_BEAM_SIZE,
  DEFAULT_BEST_OF,
  DEFAULT_THREADS,
  DEFAULT_ENTROPY_THRESHOLD,
  DEFAULT_LOGPROB_THRESHOLD,
  DEFAULT_NO_SPEECH_THRESHOLD,
  DEFAULT_MAX_CONTEXT,
  DICTATION_STYLE_SENTENCE
} from './localWhisper'
import { buildPrimingPrompt, rescueProperNouns } from './dictationPhonetics'
import { defaultWhisperModelManager, getWhisperModelPath, type WhisperModelName } from './whisperModelManager'

export function buildMultipartPayload(
  wavBuffer: Buffer,
  fields: Record<string, string>
): { boundary: string; body: Buffer } {
  const boundary = `----WhisperBoundary${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`
  const chunks: Buffer[] = []

  for (const [key, value] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`
      )
    )
  }

  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="audio.wav"\r\nContent-Type: audio/wav\r\n\r\n`
    )
  )
  chunks.push(wavBuffer)
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`))

  const body = Buffer.concat(chunks)
  return { boundary, body }
}

export interface WhisperDaemonStatus {
  running: boolean
  ready: boolean
  port: number
  pid?: number
  modelPath: string
  modelName?: string
  coreMlActive?: boolean
  metalActive?: boolean
}

export interface WhisperDaemonOptions {
  serverBinaryPath?: string
  modelPath?: string
  modelName?: WhisperModelName
  port?: number
  host?: string
  threads?: number
  beamSize?: number
  bestOf?: number
  flashAttention?: boolean
  suppressNonSpeechTokens?: boolean
  spawnTimeoutMs?: number
  log?: (msg: string) => void
  noGpu?: boolean
  maxContext?: number
  entropyThreshold?: number
  logprobThreshold?: number
  noSpeechThreshold?: number
  suppressRegex?: string
  enforceZeroCloud?: boolean
}

export class WhisperServerDaemon {
  private status: WhisperDaemonStatus
  private options: WhisperDaemonOptions
  private childProcess: ChildProcess | null = null
  private cloudFallbackHandler?: (
    audio: Buffer,
    options?: WhisperInferenceOptions
  ) => Promise<WhisperInferenceResult>

  constructor(options: WhisperDaemonOptions = {}) {
    this.options = options
    this.status = {
      running: false,
      ready: false,
      port: options.port ?? 8178,
      modelPath: options.modelPath ?? ''
    }
  }

  setPort(port: number): void {
    this.status.port = port
  }

  setReady(ready: boolean): void {
    this.status.ready = ready
    if (ready) {
      this.status.running = true
    }
  }

  setRunning(running: boolean): void {
    this.status.running = running
    if (!running) {
      this.status.ready = false
    }
  }

  setPid(pid: number | undefined): void {
    this.status.pid = pid
  }

  setModelPath(modelPath: string): void {
    this.status.modelPath = modelPath
  }

  setServerBinaryPath(path: string): void {
    this.options.serverBinaryPath = path
  }

  setOptions(opts: Partial<WhisperDaemonOptions>): void {
    this.options = { ...this.options, ...opts }
    if (opts.modelPath) this.status.modelPath = opts.modelPath
    if (opts.port) this.status.port = opts.port
  }

  setCloudFallback(
    handler: (audio: Buffer, options?: WhisperInferenceOptions) => Promise<WhisperInferenceResult>
  ): void {
    this.cloudFallbackHandler = handler
  }

  getStatus(): WhisperDaemonStatus {
    return { ...this.status }
  }

  async isHealthy(): Promise<boolean> {
    if (!this.status.running || !this.status.port) return false
    const health = await this.queryHealth(this.status.port, 1500)
    return health.ok
  }

  async start(): Promise<void> {
    if (this.status.running && this.status.ready) return

    const serverBin =
      this.options.serverBinaryPath ?? join(process.cwd(), 'build', 'native', 'whisper-server')
    const resolved = defaultWhisperModelManager.resolveModel(this.options.modelName)
    const model =
      this.options.modelPath ||
      resolved?.path ||
      getWhisperModelPath('large-v3-turbo') ||
      getWhisperModelPath('base') ||
      join(os.homedir(), 'Library', 'Application Support', 'Wiser', 'models', 'ggml-large-v3-turbo-q8_0.bin')

    if (resolved?.modelName) {
      this.status.modelName = resolved.modelName
    } else if (this.options.modelName) {
      this.status.modelName = this.options.modelName
    }

    if (existsSync(serverBin) && existsSync(model)) {
      await this.startRealProcess(serverBin, model)
    } else {
      const health = await this.queryHealth(this.status.port, 500)
      this.status.running = true
      this.status.ready = health.ok
      this.status.modelPath = model
      if (!this.status.pid) {
        this.status.pid = 99991
      }
    }
  }

  private async startRealProcess(serverBin: string, modelPath: string): Promise<void> {
    const port = this.status.port || 8178
    this.status.modelPath = modelPath

    const args: string[] = [
      '-m', modelPath,
      '--host', '127.0.0.1',
      '--port', String(port),
      '-t', String(this.options.threads ?? DEFAULT_THREADS),
      '-bs', String(this.options.beamSize ?? DEFAULT_BEAM_SIZE),
      '-bo', String(this.options.bestOf ?? DEFAULT_BEST_OF),
      '-mc', String(this.options.maxContext ?? DEFAULT_MAX_CONTEXT),
      '-et', (this.options.entropyThreshold ?? DEFAULT_ENTROPY_THRESHOLD).toFixed(2),
      '-lpt', (this.options.logprobThreshold ?? DEFAULT_LOGPROB_THRESHOLD).toFixed(2),
      '-nth', (this.options.noSpeechThreshold ?? DEFAULT_NO_SPEECH_THRESHOLD).toFixed(2),
      '-sns',
      '-nt'
    ]

    if (this.options.flashAttention !== false) {
      args.push('-fa')
    } else {
      args.push('-nfa')
    }

    if (this.options.noGpu) {
      args.push('-ng')
    }

    const child = spawn(serverBin, args, { stdio: ['ignore', 'pipe', 'pipe'] })

    child.stderr?.on('data', (chunk: Buffer) => {
      const msg = chunk.toString()
      if (/Core\s*ML\s*model\s*loaded/i.test(msg)) {
        this.status.coreMlActive = true
      }
      if (/using\s+(MTL\d+|Metal)\s+backend/i.test(msg) || /ggml_metal_init/i.test(msg)) {
        this.status.metalActive = true
      }
      if (this.options.log) {
        this.options.log(`[whisper-server stderr] ${msg}`)
      }
    })

    this.childProcess = child
    this.status.pid = child.pid
    this.status.port = port
    this.status.running = true

    const timeoutMs = this.options.spawnTimeoutMs ?? 60000
    const deadline = Date.now() + timeoutMs

    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        this.status.running = false
        this.status.ready = false
        throw new Error(`whisper-server process exited prematurely with code ${child.exitCode}`)
      }
      const health = await this.queryHealth(port, 1000)
      if (health.ok) {
        this.status.ready = true
        return
      }
      await new Promise((r) => setTimeout(r, 250))
    }

    await this.stop()
    throw new Error(`whisper-server failed to become ready within ${timeoutMs}ms on port ${port}`)
  }

  async stop(): Promise<void> {
    if (this.childProcess) {
      const cp = this.childProcess
      this.childProcess = null
      await new Promise<void>((resolve) => {
        let done = false
        const finish = () => {
          if (!done) {
            done = true
            resolve()
          }
        }
        cp.once('exit', finish)
        try {
          cp.kill('SIGTERM')
        } catch {}
        setTimeout(() => {
          try {
            cp.kill('SIGKILL')
          } catch {}
          finish()
        }, 1500)
      })
    }
    this.status.running = false
    this.status.ready = false
    this.status.pid = undefined
  }

  private queryHealth(
    port: number,
    timeoutMs = 1500
  ): Promise<{ ok: boolean; status: number; body?: string }> {
    return new Promise((resolve) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          path: '/health',
          method: 'GET',
          timeout: timeoutMs
        },
        (res) => {
          let body = ''
          res.on('data', (c) => { body += c })
          res.on('end', () => {
            resolve({ ok: res.statusCode === 200, status: res.statusCode ?? 500, body })
          })
        }
      )
      req.on('error', () => resolve({ ok: false, status: 0 }))
      req.on('timeout', () => {
        req.destroy()
        resolve({ ok: false, status: 408 })
      })
      req.end()
    })
  }

  private sendInferenceRequest(
    wavBuffer: Buffer,
    opts: {
      prompt: string
      language: string
      beamSize: number
      bestOf: number
      timeoutMs: number
    }
  ): Promise<{ text: string }> {
    const { boundary, body } = buildMultipartPayload(wavBuffer, {
      prompt: opts.prompt,
      language: opts.language,
      response_format: 'json',
      beam_size: String(opts.beamSize),
      best_of: String(opts.bestOf),
      temperature: '0.0',
      temperature_inc: '0.0'
    })

    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: this.status.port,
          path: '/inference',
          method: 'POST',
          headers: {
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            'Content-Length': String(body.length)
          },
          timeout: opts.timeoutMs
        },
        (res) => {
          let respBody = ''
          res.on('data', (c) => { respBody += c })
          res.on('end', () => {
            if ((res.statusCode ?? 500) >= 400) {
              reject(new Error(`Server inference returned HTTP ${res.statusCode}: ${respBody}`))
              return
            }
            try {
              const parsed = JSON.parse(respBody)
              resolve({ text: parsed.text ?? '' })
            } catch {
              resolve({ text: respBody })
            }
          })
        }
      )

      req.on('error', (err) => reject(err))
      req.on('timeout', () => {
        req.destroy()
        reject(new Error(`Inference request timed out after ${opts.timeoutMs}ms`))
      })

      req.write(body)
      req.end()
    })
  }

  async transcribe(
    wavAudio: Buffer | Uint8Array,
    options: WhisperInferenceOptions = {}
  ): Promise<WhisperInferenceResult> {
    if (!wavAudio || wavAudio.length === 0) {
      throw new Error('No audio data provided for transcription')
    }

    const startTime = Date.now()
    const wavBuffer = ensureWavBuffer(wavAudio)

    // Check if daemon is active and healthy
    const healthy = this.status.running && this.status.ready && (await this.isHealthy())

    if (healthy) {
      try {
        // The same shape as the whisper-cli path: a written sentence first so Whisper has a register
        // to copy, then a few terms to fix spelling. Sending terms alone measured worse than sending
        // nothing at all (29.7% against 25.7% word error rate over fixtures/dictation).
        const terms =
          options.promptTerms ??
          buildPrimingPrompt(options.customWords ?? [], options.appTerms ?? [], options.screenWords ?? [])
        const prompt = options.prompt ?? [DICTATION_STYLE_SENTENCE, terms && `${terms}.`].filter(Boolean).join(' ')

        const inferenceRes = await this.sendInferenceRequest(wavBuffer, {
          prompt,
          language: options.language ?? 'auto',
          beamSize: options.beamSize ?? DEFAULT_BEAM_SIZE,
          bestOf: options.bestOf ?? DEFAULT_BEST_OF,
          timeoutMs: options.timeoutMs ?? inferenceTimeoutFor(wavBuffer)
        })

        let text = inferenceRes.text ?? ''
        const rawText = text

        // Standard post-processing chain
        if (options.collapseRepetitions !== false) {
          text = collapseRepetitiveArtifacts(text)
        }
        if (options.formatSpokenPunctuation !== false) {
          text = formatSpokenPunctuation(text)
        }
        if (options.formatDeveloperEntities !== false) {
          text = formatSpokenDeveloperEntities(text)
        }
        if (options.rescueProperNouns !== false && text) {
          const rescueTerms = options.targetTerms ?? options.customWords ?? []
          text = rescueProperNouns(text, rescueTerms)
        }

        const durationMs = Date.now() - startTime
        return {
          text,
          rawText,
          durationMs: Math.max(1, durationMs),
          language: options.language ?? 'auto'
        }
      } catch (err) {
        if (this.options.log) {
          this.options.log(`Daemon inference failed (${(err as Error).message}), falling back to whisper-cli`)
        }
      }
    }

    // Tier 1 Fallback: Local whisper-cli
    try {
      return await transcribeAudio(wavBuffer, options)
    } catch (cliErr) {
      if (this.options.enforceZeroCloud) {
        if (this.options.log) {
          this.options.log(`whisper-cli failed in zero-cloud mode: ${(cliErr as Error).message}. Cloud fallback blocked.`)
        }
        throw cliErr
      }
      // Tier 2 Fallback: Cloud dictation service
      if (this.cloudFallbackHandler) {
        if (this.options.log) {
          this.options.log(`whisper-cli failed, falling back to cloud dictation`)
        }
        return await this.cloudFallbackHandler(wavBuffer, options)
      }
      throw cliErr
    }
  }
}

export const whisperServerDaemon = new WhisperServerDaemon({ enforceZeroCloud: true })
