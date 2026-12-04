import net from 'node:net'
import { spawn } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

export interface InsertTextResult {
  success: boolean
  methodUsed: string
  elapsedMs: number
}

export interface FocusedTextResult {
  text: string
  windowTitle: string | null
}

export interface DaemonClientOptions {
  socketPath?: string
  daemonBinaryPath?: string
  autoSpawn?: boolean
  timeoutMs?: number
  spawnWaitTimeoutMs?: number
  log?: (message: string) => void
}

interface JsonRpcRequest {
  jsonrpc: '2.0'
  id: number
  method: string
  params?: Record<string, unknown>
}

interface JsonRpcResponse<T = unknown> {
  jsonrpc: '2.0'
  id: number
  result?: T
  error?: {
    code: number
    message: string
    data?: unknown
  }
}

interface PendingRequest {
  resolve: (value: any) => void
  reject: (reason: any) => void
  timer: NodeJS.Timeout
}

const DEFAULT_SOCKET_PATH = '/tmp/wiser-daemon.sock'
const DEFAULT_TIMEOUT_MS = 3_000
const DEFAULT_SPAWN_WAIT_TIMEOUT_MS = 1_500

function resolveDefaultDaemonBinaryPath(): string {
  if (process.env.WISER_DAEMON_BIN) return process.env.WISER_DAEMON_BIN
  try {
    if (typeof app !== 'undefined' && app?.getAppPath) {
      return app.isPackaged
        ? join(process.resourcesPath, 'wiser-native-daemon')
        : join(app.getAppPath(), 'build', 'native', 'wiser-native-daemon')
    }
  } catch {
    // electron app may not be initialized
  }
  return join(process.cwd(), 'build', 'native', 'wiser-native-daemon')
}

export class DaemonClient {
  private socketPath: string
  private daemonBinaryPath: string
  private autoSpawn: boolean
  private timeoutMs: number
  private spawnWaitTimeoutMs: number
  private log: (message: string) => void

  private socket: net.Socket | null = null
  private connectingPromise: Promise<void> | null = null
  private nextId = 0
  private pendingRequests = new Map<number, PendingRequest>()
  private buffer = ''

  constructor(options: DaemonClientOptions = {}) {
    this.socketPath = options.socketPath ?? (process.env.WISER_DAEMON_SOCKET || DEFAULT_SOCKET_PATH)
    this.daemonBinaryPath = options.daemonBinaryPath ?? resolveDefaultDaemonBinaryPath()
    this.autoSpawn = options.autoSpawn ?? true
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.spawnWaitTimeoutMs = options.spawnWaitTimeoutMs ?? DEFAULT_SPAWN_WAIT_TIMEOUT_MS
    this.log = options.log ?? (() => {})
  }

  setSocketPath(path: string): void {
    if (this.socketPath !== path) {
      this.close()
      this.socketPath = path
    }
  }

  setDaemonBinaryPath(path: string): void {
    this.daemonBinaryPath = path
  }

  isConnected(): boolean {
    return this.socket !== null && !this.socket.destroyed
  }

  async connect(): Promise<void> {
    await this.ensureConnected()
  }

  private async ensureConnected(): Promise<void> {
    if (this.socket && !this.socket.destroyed) {
      return
    }
    if (!this.connectingPromise) {
      this.connectingPromise = this.performConnect().finally(() => {
        this.connectingPromise = null
      })
    }
    await this.connectingPromise
  }

  private async performConnect(): Promise<void> {
    try {
      await this.attemptSocketConnect()
      return
    } catch (initialErr) {
      if (!this.autoSpawn) {
        throw initialErr
      }
      this.log(`Daemon socket connection failed (${initialErr instanceof Error ? initialErr.message : String(initialErr)}), attempting auto-spawn...`)
    }

    if (existsSync(this.socketPath)) {
      try {
        rmSync(this.socketPath, { force: true })
      } catch {
        // stale socket file cleanup
      }
    }

    if (!existsSync(this.daemonBinaryPath)) {
      throw new Error(`Daemon binary not found at ${this.daemonBinaryPath}`)
    }

    try {
      const child = spawn(this.daemonBinaryPath, [], {
        detached: true,
        stdio: 'ignore'
      })
      child.unref()
    } catch (spawnErr) {
      throw new Error(`Failed to spawn daemon binary: ${spawnErr instanceof Error ? spawnErr.message : String(spawnErr)}`)
    }

    const start = Date.now()
    let ready = false
    while (Date.now() - start < this.spawnWaitTimeoutMs) {
      if (existsSync(this.socketPath)) {
        ready = true
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 30))
    }

    if (!ready) {
      throw new Error(`Timed out after ${this.spawnWaitTimeoutMs}ms waiting for daemon socket at ${this.socketPath}`)
    }

    // Small delay to ensure the server socket has started listening
    await new Promise((resolve) => setTimeout(resolve, 30))

    const connectDeadline = Date.now() + 1_000
    let lastErr: unknown
    while (Date.now() < connectDeadline) {
      try {
        await this.attemptSocketConnect()
        return
      } catch (err) {
        lastErr = err
        await new Promise((resolve) => setTimeout(resolve, 40))
      }
    }
    throw lastErr ?? new Error('Failed to connect to daemon socket after spawn')
  }

  private attemptSocketConnect(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let settled = false
      const socket = net.createConnection({ path: this.socketPath })

      const onConnect = () => {
        if (settled) return
        settled = true
        socket.removeListener('error', onError)
        this.socket = socket
        this.setupSocket(socket)
        resolve()
      }

      const onError = (err: Error) => {
        if (settled) return
        settled = true
        socket.destroy()
        reject(err)
      }

      socket.once('connect', onConnect)
      socket.once('error', onError)
    })
  }

  private setupSocket(socket: net.Socket): void {
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      this.buffer += chunk
      let newlineIndex: number
      while ((newlineIndex = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, newlineIndex).trim()
        this.buffer = this.buffer.slice(newlineIndex + 1)
        if (line) {
          this.handleMessage(line)
        }
      }
    })

    socket.on('error', (err) => {
      this.log(`Daemon socket error: ${err.message}`)
    })

    socket.on('close', () => {
      this.log('Daemon socket connection closed')
      this.cleanupSocket()
    })
  }

  private cleanupSocket(): void {
    if (this.socket) {
      this.socket.removeAllListeners()
      this.socket.destroy()
      this.socket = null
    }
    this.buffer = ''
    for (const [, pending] of this.pendingRequests.entries()) {
      clearTimeout(pending.timer)
      pending.reject(new Error('Connection closed'))
    }
    this.pendingRequests.clear()
  }

  private handleMessage(line: string): void {
    try {
      const response = JSON.parse(line) as JsonRpcResponse
      if (response && response.jsonrpc === '2.0' && response.id !== undefined) {
        const pending = this.pendingRequests.get(response.id)
        if (pending) {
          this.pendingRequests.delete(response.id)
          clearTimeout(pending.timer)
          if (response.error) {
            pending.reject(new Error(response.error.message || `JSON-RPC error ${response.error.code}`))
          } else {
            pending.resolve(response.result)
          }
        }
      }
    } catch (err) {
      this.log(`Failed to parse daemon response JSON: ${line}`)
    }
  }

  private async sendRequest<T>(method: string, params?: Record<string, unknown>): Promise<T> {
    await this.ensureConnected()
    if (!this.socket || this.socket.destroyed) {
      throw new Error('Socket not connected')
    }

    const id = ++this.nextId
    const request: JsonRpcRequest = {
      jsonrpc: '2.0',
      id,
      method,
      ...(params !== undefined ? { params } : {})
    }

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(id)
        reject(new Error(`JSON-RPC request ${id} (${method}) timed out after ${this.timeoutMs}ms`))
      }, this.timeoutMs)

      this.pendingRequests.set(id, {
        resolve: (val: unknown) => resolve(val as T),
        reject,
        timer
      })

      const payload = JSON.stringify(request) + '\n'
      this.socket!.write(payload, (err) => {
        if (err) {
          clearTimeout(timer)
          this.pendingRequests.delete(id)
          reject(err)
        }
      })
    })
  }

  async ping(): Promise<boolean> {
    try {
      const res = await this.sendRequest<{ status: string; version?: string; pid?: number }>('ping')
      return res?.status === 'pong'
    } catch {
      return false
    }
  }

  async insertText(
    text: string,
    targetPid?: number,
    deliveryStrategy?: 'auto' | 'ax' | 'paste',
    /** Leave Wiser's text on the clipboard after a paste: the caller puts theirs back once, when its whole run is done. */
    keepOnClipboard = false
  ): Promise<InsertTextResult> {
    const params: Record<string, unknown> = {
      text,
      deliveryStrategy: deliveryStrategy ?? 'auto',
      ...(keepOnClipboard ? { keepOnClipboard: true } : {})
    }
    if (targetPid !== undefined) {
      params.targetPid = targetPid
    }
    return this.sendRequest<InsertTextResult>('text.insert', params)
  }

  async readFocusedText(): Promise<FocusedTextResult | null> {
    try {
      const res = await this.sendRequest<FocusedTextResult | null>('text.read')
      return res ?? null
    } catch (err) {
      this.log(`readFocusedText failed: ${err instanceof Error ? err.message : String(err)}`)
      return null
    }
  }

  close(): void {
    this.connectingPromise = null
    this.cleanupSocket()
  }
}

export const daemonClient = new DaemonClient()

export function setDaemonBinaryPath(path: string | null): void {
  if (path) daemonClient.setDaemonBinaryPath(path)
}

export function setDaemonSocketPath(path: string | null): void {
  if (path) daemonClient.setSocketPath(path)
}
