import type { ProjectCapsule, ProjectCapsuleStore } from './projectCapsuleStore'
import {
  formatCapsuleForInjection,
  shouldSuggestInjection,
  type AiSurfaceTarget
} from './aiSurfaceDetector'
import {
  daemonClient as defaultDaemonClient,
  DaemonClient,
  type InsertTextResult
} from './daemonClient'
import type { AnswerCard, VoiceCommand } from '../shared/ipc'

export interface ActiveSuggestion {
  capsule: ProjectCapsule
  targetApp: string
  at: number
}

export interface InjectionResult {
  success: boolean
  charactersInserted: number
}

export type CapsuleStoreLike =
  | ProjectCapsuleStore
  | { list(): Promise<ProjectCapsule[]> }

export type DaemonClientLike =
  | DaemonClient
  | {
      insertText(
        text: string,
        targetPid?: number,
        deliveryStrategy?: 'auto' | 'ax' | 'paste'
      ): Promise<InsertTextResult>
    }

export interface VoiceWindowLike {
  send(command: VoiceCommand): void
}

export interface OverlayWindowManagerLike {
  showAnswerCard(card: AnswerCard): void
  dismissAnswerCard?(): void
}

export interface ContextInjectionBridgeOptions {
  capsuleStore?: CapsuleStoreLike | null
  daemonClient?: DaemonClientLike
  daemon?: DaemonClientLike
  showCard?: (card: AnswerCard) => void
  dismissCard?: () => void
  voiceWindow?: VoiceWindowLike | null
  playCue?: (cue: 'card' | 'error') => void
  overlayWindowManager?: OverlayWindowManagerLike | null
  autoDismissMs?: number
  log?: (message: string) => void
  onDismiss?: () => void
  onSuggest?: (suggestion: ActiveSuggestion) => void
}

export const DEFAULT_AUTO_DISMISS_MS = 7_000

/**
 * ContextInjectionBridge coordinates universal context injection between:
 * - ProjectCapsuleStore (persisted architectural state & decisions)
 * - AiSurfaceDetector (detects target AI surfaces & evaluates injection rules)
 * - DaemonClient (low-latency native AX / typed text insertion)
 * - OverlayWindowManager / showCard (floating context suggestion UI)
 * - VoiceWindow (sound cue feedback upon injection)
 */
export class ContextInjectionBridge {
  private capsuleStore: CapsuleStoreLike | null = null
  private daemonClient: DaemonClientLike
  private showCard?: (card: AnswerCard) => void
  private dismissCard?: () => void
  private voiceWindow?: VoiceWindowLike | null
  private playCue?: (cue: 'card' | 'error') => void
  private overlayWindowManager?: OverlayWindowManagerLike | null
  private autoDismissMs: number
  private log: (message: string) => void
  private onDismiss?: () => void
  private onSuggest?: (suggestion: ActiveSuggestion) => void

  public activeSuggestion: ActiveSuggestion | null = null
  private autoDismissTimer: NodeJS.Timeout | null = null

  constructor(
    capsuleStoreOrOptions?: CapsuleStoreLike | ContextInjectionBridgeOptions | null,
    daemon?: DaemonClientLike,
    showCard?: (card: AnswerCard) => void,
    voiceWindow?: VoiceWindowLike | null,
    options?: ContextInjectionBridgeOptions
  ) {
    let opts: ContextInjectionBridgeOptions = {}

    if (
      capsuleStoreOrOptions &&
      typeof (capsuleStoreOrOptions as Record<string, unknown>).list === 'function'
    ) {
      this.capsuleStore = capsuleStoreOrOptions as CapsuleStoreLike
      opts = options ?? {}
    } else if (capsuleStoreOrOptions && typeof capsuleStoreOrOptions === 'object') {
      opts = capsuleStoreOrOptions as ContextInjectionBridgeOptions
      this.capsuleStore = opts.capsuleStore ?? null
    }

    this.daemonClient = daemon ?? opts.daemonClient ?? opts.daemon ?? defaultDaemonClient
    this.showCard = showCard ?? opts.showCard
    this.dismissCard = opts.dismissCard
    this.voiceWindow = voiceWindow !== undefined ? voiceWindow : opts.voiceWindow
    this.playCue = opts.playCue
    this.overlayWindowManager = opts.overlayWindowManager
    this.autoDismissMs = opts.autoDismissMs ?? DEFAULT_AUTO_DISMISS_MS
    this.log = opts.log ?? (() => {})
    this.onDismiss = opts.onDismiss
    this.onSuggest = opts.onSuggest

    if (
      !this.showCard &&
      this.overlayWindowManager &&
      typeof this.overlayWindowManager.showAnswerCard === 'function'
    ) {
      this.showCard = (card: AnswerCard) => this.overlayWindowManager!.showAnswerCard(card)
    }
  }

  setCapsuleStore(store: CapsuleStoreLike | null): void {
    this.capsuleStore = store
  }

  getActiveSuggestion(): ActiveSuggestion | null {
    return this.activeSuggestion
  }

  hasActiveSuggestion(): boolean {
    return this.activeSuggestion !== null
  }

  /**
   * Checks focus on an application window/surface. If it is an AI surface, a recent project
   * capsule exists, and injection conditions pass, displays a floating suggestion card
   * with a 7-second auto-dismiss timer.
   */
  async checkWindowFocus(
    target: AiSurfaceTarget,
    fieldText?: string
  ): Promise<boolean> {
    if (!this.capsuleStore) {
      return false
    }

    try {
      const capsules = await this.capsuleStore.list()
      if (!capsules || capsules.length === 0) {
        if (this.activeSuggestion) {
          this.dismissActiveSuggestion()
        }
        return false
      }

      // Most recent capsule by updatedAt
      const sorted = [...capsules].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
      const capsule = sorted[0]!

      if (!shouldSuggestInjection(capsule, target, fieldText)) {
        if (this.activeSuggestion) {
          this.dismissActiveSuggestion()
        }
        return false
      }

      // Clear previous auto-dismiss timer before resetting
      if (this.autoDismissTimer) {
        clearTimeout(this.autoDismissTimer)
        this.autoDismissTimer = null
      }

      const targetApp = target.appName || target.windowTitle || target.bundleId || 'Unknown'
      this.activeSuggestion = {
        capsule,
        targetApp,
        at: Date.now()
      }
      this.onSuggest?.(this.activeSuggestion)

      const projectName = (capsule.projectName || 'Active Project').trim()
      const cleanProjectName =
        projectName.startsWith('[') && projectName.endsWith(']')
          ? projectName.slice(1, -1)
          : projectName

      const title = `💡 Context Available: [${cleanProjectName}]`

      const summaryParts: string[] = []
      if (capsule.architecture?.stack) {
        summaryParts.push(`📦 Stack: ${capsule.architecture.stack}`)
      }

      const activeDecisions = (capsule.architecture?.keyDecisions ?? []).filter(
        (d) => d.status !== 'superseded'
      )

      if (activeDecisions.length > 0) {
        const decisionsSummary = activeDecisions
          .slice(0, 3)
          .map((d) => `• ${d.topic ? `[${d.topic}] ` : ''}${d.decision}`)
          .join('\n')
        summaryParts.push(`Key Decisions:\n${decisionsSummary}`)
      } else if (capsule.activeState?.currentTask) {
        summaryParts.push(`🎯 Current Task: ${capsule.activeState.currentTask}`)
      }

      summaryParts.push('[ Tab to Inject ]')

      const card: AnswerCard = {
        id: `context-suggestion-${capsule.projectId}`,
        kind: 'reply',
        title,
        text: summaryParts.join('\n\n')
      }

      if (this.showCard) {
        this.showCard(card)
      } else if (
        this.overlayWindowManager &&
        typeof this.overlayWindowManager.showAnswerCard === 'function'
      ) {
        this.overlayWindowManager.showAnswerCard(card)
      }

      this.autoDismissTimer = setTimeout(() => {
        this.dismissActiveSuggestion()
      }, this.autoDismissMs)

      return true
    } catch (err) {
      this.log(`checkWindowFocus error: ${err instanceof Error ? err.message : String(err)}`)
      return false
    }
  }

  /**
   * Injects the active project context into the focused AI surface:
   * 1. Formats capsule via formatCapsuleForInjection.
   * 2. Injects directly via daemonClient.insertText.
   * 3. Plays sound cue.
   * 4. Clears active suggestion and dismisses the suggestion card.
   */
  async injectActiveContext(): Promise<InjectionResult> {
    if (!this.activeSuggestion) {
      return { success: false, charactersInserted: 0 }
    }

    const { capsule } = this.activeSuggestion
    const textToInject = formatCapsuleForInjection(capsule)

    try {
      const result = await this.daemonClient.insertText(textToInject)
      if (result && result.success) {
        this.playSoundCue()
        this.dismissActiveSuggestion()
        return {
          success: true,
          charactersInserted: textToInject.length
        }
      }
      return { success: false, charactersInserted: 0 }
    } catch (err) {
      this.log(`injectActiveContext error: ${err instanceof Error ? err.message : String(err)}`)
      return { success: false, charactersInserted: 0 }
    }
  }

  /**
   * Dismisses any active context injection suggestion, cancels the auto-dismiss timer,
   * and closes the floating suggestion card.
   */
  dismissActiveSuggestion(): void {
    if (this.autoDismissTimer) {
      clearTimeout(this.autoDismissTimer)
      this.autoDismissTimer = null
    }

    this.activeSuggestion = null

    if (this.dismissCard) {
      this.dismissCard()
    } else if (typeof this.overlayWindowManager?.dismissAnswerCard === 'function') {
      this.overlayWindowManager.dismissAnswerCard()
    }

    this.onDismiss?.()
  }

  private playSoundCue(): void {
    if (this.playCue) {
      this.playCue('card')
    } else if (this.voiceWindow && typeof this.voiceWindow.send === 'function') {
      this.voiceWindow.send({ type: 'play-cue', cue: 'card' })
    }
  }

  dispose(): void {
    this.dismissActiveSuggestion()
  }
}

export function createContextInjectionBridge(
  options?: ContextInjectionBridgeOptions
): ContextInjectionBridge {
  return new ContextInjectionBridge(options)
}

export interface GlobalShortcutLike {
  register(accelerator: string, callback: () => void): boolean
  unregister(accelerator: string): void
  isRegistered?(accelerator: string): boolean
}

export interface WireContextInjectionOptions {
  capsuleStore: CapsuleStoreLike
  daemonClient: DaemonClientLike
  showCard: (card: AnswerCard) => void
  voiceWindow?: VoiceWindowLike | null
  overlayWindowManager?: OverlayWindowManagerLike | null
  log?: (message: string) => void
  globalShortcutImpl?: GlobalShortcutLike
  captureAnchorFn?: () => Promise<{ appName: string; bundleId: string; windowTitle: string | null } | null>
  pollIntervalMs?: number
}

export interface ContextInjectionWiring {
  bridge: ContextInjectionBridge
  evaluateFocus(explicitTarget?: AiSurfaceTarget, fieldText?: string): Promise<boolean>
  registerShortcuts(): void
  unregisterShortcuts(): void
  areShortcutsRegistered(): boolean
  startPolling(intervalMs?: number): void
  stopPolling(): void
  dispose(): void
}

/**
 * Wires ContextInjectionBridge into application lifecycle, window focus changes,
 * and keyboard shortcuts (Tab to inject, Esc to dismiss).
 */
export function wireContextInjection(options: WireContextInjectionOptions): ContextInjectionWiring {
  const log = options.log ?? (() => {})
  const globalShortcutRef = options.globalShortcutImpl

  let areShortcutsRegistered = false

  const registerShortcuts = (): void => {
    if (areShortcutsRegistered || !globalShortcutRef) return
    areShortcutsRegistered = true

    try {
      globalShortcutRef.register('Tab', () => {
        unregisterShortcuts()
        void bridge.injectActiveContext()
      })
    } catch (err) {
      log(`could not register Tab shortcut: ${err instanceof Error ? err.message : String(err)}`)
    }

    try {
      globalShortcutRef.register('Escape', () => {
        unregisterShortcuts()
        bridge.dismissActiveSuggestion()
      })
    } catch (err) {
      log(`could not register Escape shortcut: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const unregisterShortcuts = (): void => {
    if (!areShortcutsRegistered || !globalShortcutRef) return
    areShortcutsRegistered = false

    try {
      globalShortcutRef.unregister('Tab')
    } catch {}
    try {
      globalShortcutRef.unregister('Escape')
    } catch {}
  }

  const bridge = new ContextInjectionBridge(
    options.capsuleStore,
    options.daemonClient,
    options.showCard,
    options.voiceWindow,
    {
      overlayWindowManager: options.overlayWindowManager,
      log,
      onSuggest: () => {
        registerShortcuts()
      },
      onDismiss: () => {
        unregisterShortcuts()
      }
    }
  )

  let lastFocusKey: string | null = null

  const evaluateFocus = async (
    explicitTarget?: AiSurfaceTarget,
    fieldText?: string
  ): Promise<boolean> => {
    try {
      let target = explicitTarget
      if (!target && options.captureAnchorFn) {
        const anchor = await options.captureAnchorFn().catch(() => null)
        if (!anchor) return false
        target = {
          appName: anchor.appName,
          bundleId: anchor.bundleId,
          windowTitle: anchor.windowTitle || undefined
        }
      }

      if (!target) return false

      const focusKey = `${target.bundleId ?? ''}:${target.windowTitle ?? ''}`
      if (focusKey === lastFocusKey && bridge.hasActiveSuggestion()) {
        return false
      }
      lastFocusKey = focusKey

      let existingText = fieldText
      if (existingText === undefined) {
        try {
          const focused = await (options.daemonClient as { readFocusedText?(): Promise<{ text: string } | null> }).readFocusedText?.().catch(() => null)
          if (focused?.text) existingText = focused.text
        } catch {}
      }

      const suggested = await bridge.checkWindowFocus(target, existingText)
      if (suggested) {
        registerShortcuts()
      } else if (!bridge.hasActiveSuggestion()) {
        unregisterShortcuts()
      }
      return suggested
    } catch (err) {
      log(`evaluateFocus error: ${err instanceof Error ? err.message : String(err)}`)
      return false
    }
  }

  let pollTimer: NodeJS.Timeout | null = null
  /** A check still running: on a busy Mac one can outlast the interval, and they used to pile up. */
  let checking = false

  const startPolling = (intervalMs = options.pollIntervalMs ?? 1_500): void => {
    if (pollTimer) return
    pollTimer = setInterval(() => {
      if (checking) return
      checking = true
      void Promise.resolve(evaluateFocus())
        .catch(() => undefined)
        .finally(() => {
          checking = false
        })
    }, intervalMs)
  }

  const stopPolling = (): void => {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
  }

  const dispose = (): void => {
    stopPolling()
    unregisterShortcuts()
    bridge.dispose()
  }

  return {
    bridge,
    evaluateFocus,
    registerShortcuts,
    unregisterShortcuts,
    areShortcutsRegistered: () => areShortcutsRegistered,
    startPolling,
    stopPolling,
    dispose
  }
}
