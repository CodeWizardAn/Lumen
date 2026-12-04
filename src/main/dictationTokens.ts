import type { DictationStart } from '../shared/ipc'
import { mintDictationToken } from './wiserServer'

/** Tokens last 15 minutes; one older than this is thrown away rather than risk it expiring mid-dictation. */
const TOKEN_FRESH_FOR_MS = 12 * 60 * 1000

/**
 * The server decides how the next dictation is transcribed. Live streaming
 * needs a fresh single-use token each time, and minting one takes a second or
 * more, so the answer is kept ready and dictation starts the moment the key is
 * held; using it fetches the next.
 */
export class DictationTokens {
  private ready: { token: Promise<DictationStart>; mintedAt: number } | null = null

  constructor(
    private readonly deviceId: string,
    private readonly log: (message: string) => void,
    /** Dictation stays on this Mac: no token, the phrase engine and the local model. Asked each time. */
    private readonly isOnDevice: () => boolean = () => true
  ) {}

  /** Fetches the next token in the background. */
  prepare(): void {
    if (this.isOnDevice()) {
      this.ready = null
      return
    }
    const token = mintDictationToken(this.deviceId)
    const ready = { token, mintedAt: Date.now() }
    this.ready = ready
    token.catch((error: unknown) => {
      this.log(`could not get a live dictation token: ${error instanceof Error ? error.message : String(error)}`)
      if (this.ready === ready) this.ready = null
    })
  }

  async take(): Promise<DictationStart> {
    if (this.isOnDevice()) {
      return { engine: 'phrases' as const, onDevice: true }
    }
    const ready = this.ready && Date.now() - this.ready.mintedAt < TOKEN_FRESH_FOR_MS ? this.ready : null
    this.ready = null
    const tokenPromise = ready?.token ?? mintDictationToken(this.deviceId)
    // Single use: the next dictation needs its own.
    this.prepare()
    return tokenPromise.catch((error: unknown) => {
      this.log(`live dictation token unavailable (${error instanceof Error ? error.message : String(error)}), using phrases engine`)
      return { engine: 'phrases' as const }
    })
  }
}
