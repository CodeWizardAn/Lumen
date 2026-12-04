import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { VoiceStatus } from '../shared/ipc'

/**
 * Wiser alive in the MacBook notch (native/wiser-notch). At rest the notch is just the notch; while Wiser does
 * something it grows sideways inside the menu bar, the colour of what is happening, with the voice in its bars:
 * coral while dictating, cyan while it hears a question, violet while it thinks and answers, a mint flash for a save
 * and a rose one for an error. This file only says what is happening; the helper draws it.
 */

export type NotchMode = 'idle' | 'dictating' | 'listening' | 'thinking' | 'speaking'
export type NotchFlash = 'saved' | 'error'

/** What the notch shows for where a spoken question is. A dictation in progress outranks it: it is the one they hear. */
export function notchModeFor(isDictating: boolean, voice: VoiceStatus['kind'] | null): NotchMode {
  if (isDictating) return 'dictating'
  if (voice === 'listening' || voice === 'thinking' || voice === 'speaking') return voice
  return 'idle'
}

/** Loudness is sent at most this often: the bars ease between readings, and the voice sends about 30 a second. */
const LEVEL_EVERY_MS = 50
/** A helper that keeps dying is left alone after this many restarts: the notch is a nicety, never worth a loop. */
const MAX_RESTARTS = 3

export class Notch {
  private child: ChildProcess | null = null
  private restarts = 0
  private isDictating = false
  private voice: VoiceStatus['kind'] | null = null
  private shown: NotchMode = 'idle'
  private lastLevelAt = 0

  constructor(
    private readonly binaryPath: string | null,
    private readonly log: (line: string) => void,
    private readonly spawnHelper: (path: string) => ChildProcess = (path) => spawn(path, [], { stdio: ['pipe', 'ignore', 'ignore'] })
  ) {}

  start(): void {
    if (!this.binaryPath || !existsSync(this.binaryPath) || this.child) return
    const child = this.spawnHelper(this.binaryPath)
    this.child = child
    child.on('exit', (code) => {
      if (this.child !== child) return
      this.child = null
      if (code === 0 || this.restarts >= MAX_RESTARTS) return
      this.restarts += 1
      this.log(`notch: helper stopped (${code ?? 'signal'}); starting it again`)
      this.start()
      this.send(`mode ${this.shown}`)
    })
    child.stdin?.on('error', () => undefined)
  }

  stop(): void {
    const child = this.child
    this.child = null
    // Closing its input is how it knows to go: it quits on its own.
    child?.stdin?.end()
  }

  dictating(isDictating: boolean): void {
    this.isDictating = isDictating
    this.update()
  }

  voiceStatus(kind: VoiceStatus['kind']): void {
    this.voice = kind
    if (kind === 'error') this.flash('error')
    this.update()
  }

  flash(kind: NotchFlash): void {
    this.send(`flash ${kind}`)
  }

  /**
   * Runs Wiser's own screen capture with the notch left out of it (it must see their screen, not itself); only for the
   * capture, so the notch still shows in their own screen recordings. The overlay does the same (overlayWindows.ts).
   */
  async whileHiddenFromCapture<T>(capture: () => Promise<T>): Promise<T> {
    this.send('capture hide')
    try {
      return await capture()
    } finally {
      this.send('capture show')
    }
  }

  /** The voice's loudness, 0..1: theirs while they talk, Wiser's while it answers. */
  level(loudness: number): void {
    if (this.shown === 'idle' || this.shown === 'thinking') return
    const now = Date.now()
    if (now - this.lastLevelAt < LEVEL_EVERY_MS) return
    this.lastLevelAt = now
    this.send(`level ${Math.min(1, Math.max(0, loudness)).toFixed(3)}`)
  }

  private update(): void {
    const next = notchModeFor(this.isDictating, this.voice)
    if (next === this.shown) return
    this.shown = next
    this.send(`mode ${next}`)
  }

  private send(line: string): void {
    const stdin = this.child?.stdin
    if (!stdin || stdin.destroyed) return
    stdin.write(`${line}\n`)
  }
}
