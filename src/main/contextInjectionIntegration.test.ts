import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  wireContextInjection,
  type ContextInjectionWiring,
  type GlobalShortcutLike
} from './contextInjectionBridge'
import { handleCardActions } from './cardActions'
import type { AnswerCard, CardAction, CardActionResult } from '../shared/ipc'
import type { ProjectCapsule } from './projectCapsuleStore'
import { ipcMain, type WebContents } from 'electron'

// Mock Electron modules
vi.mock('electron', () => {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  return {
    app: {
      getPath: vi.fn(() => '/mock/userData'),
      isPackaged: false
    },
    ipcMain: {
      handle: vi.fn((channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
        handlers.set(channel, handler)
      }),
      // Helper for test invocation
      _invoke: (channel: string, event: unknown, ...args: unknown[]) => {
        const handler = handlers.get(channel)
        if (!handler) throw new Error(`No handler registered for ${channel}`)
        return handler(event, ...args)
      },
      _clear: () => handlers.clear()
    },
    clipboard: {
      write: vi.fn(),
      writeText: vi.fn()
    },
    ClipboardItem: class {},
    nativeImage: {
      createFromDataURL: vi.fn(() => ({ isEmpty: () => true }))
    },
    shell: {
      showItemInFolder: vi.fn()
    }
  }
})

describe('Context Injection Integration', () => {
  let sampleCapsule: ProjectCapsule
  let mockStore: {
    list: () => Promise<ProjectCapsule[]>
    get: (id: string) => Promise<ProjectCapsule | null>
    save: (c: ProjectCapsule) => Promise<ProjectCapsule>
  }
  let mockDaemonClient: {
    insertText: ReturnType<typeof vi.fn>
    readFocusedText: ReturnType<typeof vi.fn>
  }
  let cardsShown: AnswerCard[]
  let cardsDismissed: number
  let voiceCommands: Array<{ type: string; [key: string]: unknown }>
  let registeredShortcuts: Map<string, () => void>
  let mockGlobalShortcut: GlobalShortcutLike
  let wiring: ContextInjectionWiring | null = null

  beforeEach(() => {
    vi.useFakeTimers()
    cardsShown = []
    cardsDismissed = 0
    voiceCommands = []
    registeredShortcuts = new Map()

    sampleCapsule = {
      projectId: 'proj-wisey',
      projectName: 'Wisey Project',
      lastSourceApp: 'com.apple.dt.Xcode',
      updatedAt: Date.now() - 1000 * 60 * 10, // 10 minutes ago (fresh)
      version: 1,
      architecture: {
        stack: 'TypeScript, Electron, Swift, Metal',
        keyDecisions: [
          { id: 'dec-1', topic: 'Audio', decision: 'Use native Metal Whisper CLI', status: 'active', timestamp: Date.now() },
          { id: 'dec-2', topic: 'IPC', decision: 'UNIX domain socket daemon', status: 'active', timestamp: Date.now() },
          { id: 'dec-3', topic: 'Old', decision: 'Legacy HTTP fallback', status: 'superseded', timestamp: Date.now() }
        ]
      },
      activeState: {
        currentTask: 'Implement Phase 4 Universal Context Injection',
        findings: '',
        blockers: []
      },
      constraints: []
    }

    mockStore = {
      list: vi.fn(async () => [sampleCapsule]),
      get: vi.fn(async (id: string) => (id === sampleCapsule.projectId ? sampleCapsule : null)),
      save: vi.fn(async (c: ProjectCapsule) => c)
    }

    mockDaemonClient = {
      insertText: vi.fn(async () => ({ success: true, methodUsed: 'ax', elapsedMs: 3.5 })),
      readFocusedText: vi.fn(async () => null)
    }

    mockGlobalShortcut = {
      register: vi.fn((acc: string, cb: () => void) => {
        registeredShortcuts.set(acc, cb)
        return true
      }),
      unregister: vi.fn((acc: string) => {
        registeredShortcuts.delete(acc)
      }),
      isRegistered: vi.fn((acc: string) => registeredShortcuts.has(acc))
    }
  })

  afterEach(() => {
    if (wiring) {
      wiring.dispose()
      wiring = null
    }
    vi.useRealTimers()
    vi.clearAllMocks()
    ;(ipcMain as unknown as { _clear: () => void })._clear()
  })

  function createTestWiring(customCapsule?: ProjectCapsule) {
    if (customCapsule) {
      sampleCapsule = customCapsule
    }
    wiring = wireContextInjection({
      capsuleStore: mockStore,
      daemonClient: mockDaemonClient,
      showCard: (card) => {
        cardsShown.push(card)
      },
      voiceWindow: {
        send: (cmd) => {
          voiceCommands.push(cmd)
        }
      },
      overlayWindowManager: {
        showAnswerCard: (card) => {
          cardsShown.push(card)
        },
        dismissAnswerCard: () => {
          cardsDismissed++
        }
      },
      globalShortcutImpl: mockGlobalShortcut,
      pollIntervalMs: 1000
    })
    return wiring
  }

  it('detects AI surface on focus change, displays suggestion card, and registers Tab/Esc shortcuts', async () => {
    const w = createTestWiring()

    // Simulate focus change to ChatGPT desktop app
    const suggested = await w.evaluateFocus({
      appName: 'ChatGPT',
      bundleId: 'com.openai.chat',
      windowTitle: 'ChatGPT'
    })

    expect(suggested).toBe(true)
    expect(cardsShown.length).toBe(1)
    const card = cardsShown[0]!
    expect(card.kind).toBe('reply')
    expect(card.id).toBe(`context-suggestion-${sampleCapsule.projectId}`)
    expect(card.title).toBe('💡 Context Available: [Wisey Project]')
    const replyCard = card as Extract<AnswerCard, { kind: 'reply' }>
    expect(replyCard.text).toContain('📦 Stack: TypeScript, Electron, Swift, Metal')
    expect(replyCard.text).toContain('Use native Metal Whisper CLI')
    expect(replyCard.text).toContain('[ Tab to Inject ]')
    // Superseded decision should be filtered out
    expect(replyCard.text).not.toContain('Legacy HTTP fallback')

    // Shortcuts should be registered
    expect(w.areShortcutsRegistered()).toBe(true)
    expect(registeredShortcuts.has('Tab')).toBe(true)
    expect(registeredShortcuts.has('Escape')).toBe(true)
  })

  it('triggers injection on Tab shortcut, inserts formatted context via daemon, plays cue, and cleans up', async () => {
    const w = createTestWiring()

    await w.evaluateFocus({
      appName: 'ChatGPT',
      bundleId: 'com.openai.chat'
    })

    expect(w.areShortcutsRegistered()).toBe(true)
    const tabHandler = registeredShortcuts.get('Tab')!
    expect(tabHandler).toBeDefined()

    // Trigger Tab press
    tabHandler()

    // Let async injection complete
    await vi.runAllTimersAsync()

    // Verify daemonClient received formatted context
    expect(mockDaemonClient.insertText).toHaveBeenCalledTimes(1)
    const injectedText = mockDaemonClient.insertText.mock.calls[0]![0] as string
    expect(injectedText).toContain('> **Project Context:** Wisey Project')
    expect(injectedText).toContain('> **Stack:** TypeScript, Electron, Swift, Metal')
    expect(injectedText).toContain('### Key Architecture Decisions:')
    expect(injectedText).toContain('Use native Metal Whisper CLI')
    expect(injectedText).toContain('UNIX domain socket daemon')
    expect(injectedText).toContain('### Current Task:')
    expect(injectedText).toContain('Implement Phase 4 Universal Context Injection')

    // Verify sound cue was dispatched
    expect(voiceCommands).toEqual([{ type: 'play-cue', cue: 'card' }])

    // Verify suggestion cleared and shortcuts unregistered
    expect(w.bridge.hasActiveSuggestion()).toBe(false)
    expect(w.areShortcutsRegistered()).toBe(false)
    expect(registeredShortcuts.has('Tab')).toBe(false)
    expect(registeredShortcuts.has('Escape')).toBe(false)
  })

  it('dismisses suggestion on Esc shortcut without injecting text', async () => {
    const w = createTestWiring()

    await w.evaluateFocus({
      appName: 'Claude',
      bundleId: 'com.anthropic.claude'
    })

    expect(w.areShortcutsRegistered()).toBe(true)
    const escHandler = registeredShortcuts.get('Escape')!
    expect(escHandler).toBeDefined()

    // Trigger Esc press
    escHandler()

    expect(mockDaemonClient.insertText).not.toHaveBeenCalled()
    expect(voiceCommands.length).toBe(0)
    expect(w.bridge.hasActiveSuggestion()).toBe(false)
    expect(w.areShortcutsRegistered()).toBe(false)
    expect(registeredShortcuts.has('Tab')).toBe(false)
    expect(registeredShortcuts.has('Escape')).toBe(false)
    expect(cardsDismissed).toBe(1)
  })

  it('handles card button click action { kind: "inject-context" } via handleCardActions', async () => {
    const w = createTestWiring()

    // Set up suggestion
    await w.evaluateFocus({
      appName: 'Cursor',
      bundleId: 'com.todesktop.230313mzl4w4u92'
    })
    expect(w.bridge.hasActiveSuggestion()).toBe(true)

    // Register card action handlers
    handleCardActions(
      () => true, // isOverlay
      { enqueuePaste: vi.fn(), enqueue: vi.fn(), enqueueTask: vi.fn() } as unknown as Parameters<typeof handleCardActions>[1],
      {} as unknown as Parameters<typeof handleCardActions>[2],
      { run: vi.fn(), stop: vi.fn() },
      () => {},
      undefined,
      () => w.bridge
    )

    // Invoke inject-context IPC action
    const result = await (ipcMain as unknown as { _invoke: (ch: string, ev: unknown, act: CardAction) => Promise<CardActionResult> })
      ._invoke('overlay:card-action', { sender: {} as WebContents }, { kind: 'inject-context' })

    expect(result.ok).toBe(true)
    expect(result.message).toBe('Injected context')
    expect(mockDaemonClient.insertText).toHaveBeenCalledTimes(1)
    expect(voiceCommands).toEqual([{ type: 'play-cue', cue: 'card' }])
    expect(w.bridge.hasActiveSuggestion()).toBe(false)
  })

  it('enforces anti-loop rule: does not suggest injection if target matches lastSourceApp', async () => {
    const w = createTestWiring()

    // target is Xcode, which matches sampleCapsule.lastSourceApp ('com.apple.dt.Xcode')
    const suggested = await w.evaluateFocus({
      appName: 'Xcode',
      bundleId: 'com.apple.dt.Xcode'
    })

    expect(suggested).toBe(false)
    expect(cardsShown.length).toBe(0)
    expect(w.areShortcutsRegistered()).toBe(false)
  })

  it('enforces non-intrusive rule: does not suggest injection if existing field has > 15 characters', async () => {
    const w = createTestWiring()

    // User is already typing a prompt in ChatGPT
    const suggested = await w.evaluateFocus(
      {
        appName: 'ChatGPT',
        bundleId: 'com.openai.chat'
      },
      'Tell me how to write a Swift daemon socket server' // > 15 chars
    )

    expect(suggested).toBe(false)
    expect(cardsShown.length).toBe(0)
    expect(w.areShortcutsRegistered()).toBe(false)
  })

  it('reads existing field text via daemonClient.readFocusedText to respect non-intrusive rule', async () => {
    const w = createTestWiring()

    mockDaemonClient.readFocusedText.mockResolvedValueOnce({
      text: 'Already typed more than fifteen characters',
      windowTitle: 'ChatGPT'
    })

    const suggested = await w.evaluateFocus({
      appName: 'ChatGPT',
      bundleId: 'com.openai.chat'
    })

    expect(suggested).toBe(false)
    expect(cardsShown.length).toBe(0)
  })

  it('enforces freshness rule: does not suggest if capsule is older than 4 hours', async () => {
    sampleCapsule.updatedAt = Date.now() - 1000 * 60 * 60 * 5 // 5 hours ago
    const w = createTestWiring()

    const suggested = await w.evaluateFocus({
      appName: 'ChatGPT',
      bundleId: 'com.openai.chat'
    })

    expect(suggested).toBe(false)
    expect(cardsShown.length).toBe(0)
  })

  it('dismisses active suggestion if window focus moves to a non-AI app (e.g. Finder or Slack)', async () => {
    const w = createTestWiring()

    // First focus an AI surface
    await w.evaluateFocus({
      appName: 'ChatGPT',
      bundleId: 'com.openai.chat'
    })
    expect(w.bridge.hasActiveSuggestion()).toBe(true)
    expect(w.areShortcutsRegistered()).toBe(true)

    // Now focus moves to Finder
    const suggested = await w.evaluateFocus({
      appName: 'Finder',
      bundleId: 'com.apple.finder'
    })

    expect(suggested).toBe(false)
    expect(w.bridge.hasActiveSuggestion()).toBe(false)
    expect(w.areShortcutsRegistered()).toBe(false)
    expect(cardsDismissed).toBe(1)
  })

  it('auto-dismisses suggestion after 7 seconds timeout and unregisters shortcuts', async () => {
    const w = createTestWiring()

    await w.evaluateFocus({
      appName: 'ChatGPT',
      bundleId: 'com.openai.chat'
    })
    expect(w.bridge.hasActiveSuggestion()).toBe(true)
    expect(w.areShortcutsRegistered()).toBe(true)

    // Advance 6.9s -> still active
    vi.advanceTimersByTime(6900)
    expect(w.bridge.hasActiveSuggestion()).toBe(true)
    expect(w.areShortcutsRegistered()).toBe(true)

    // Advance 200ms -> 7.1s reached
    vi.advanceTimersByTime(200)
    expect(w.bridge.hasActiveSuggestion()).toBe(false)
    expect(w.areShortcutsRegistered()).toBe(false)
    expect(cardsDismissed).toBe(1)
  })

  it('supports periodic focus polling and clean disposal', async () => {
    const w = createTestWiring()
    const captureAnchorSpy = vi.fn(async () => ({
      appName: 'ChatGPT',
      bundleId: 'com.openai.chat',
      windowTitle: 'ChatGPT - Project'
    }))

    // Re-create wiring with captureAnchorFn
    w.dispose()
    const polledWiring = wireContextInjection({
      capsuleStore: mockStore,
      daemonClient: mockDaemonClient,
      showCard: (c) => cardsShown.push(c),
      globalShortcutImpl: mockGlobalShortcut,
      captureAnchorFn: captureAnchorSpy,
      pollIntervalMs: 500
    })

    polledWiring.startPolling(500)

    // Advance timer to trigger poll
    await vi.advanceTimersByTimeAsync(500)
    expect(captureAnchorSpy).toHaveBeenCalled()
    expect(polledWiring.bridge.hasActiveSuggestion()).toBe(true)

    polledWiring.dispose()
    expect(polledWiring.bridge.hasActiveSuggestion()).toBe(false)
    expect(polledWiring.areShortcutsRegistered()).toBe(false)
  })
})
