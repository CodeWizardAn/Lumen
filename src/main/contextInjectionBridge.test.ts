import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ContextInjectionBridge,
  createContextInjectionBridge,
  DEFAULT_AUTO_DISMISS_MS
} from './contextInjectionBridge'
import type { ProjectCapsule } from './projectCapsuleStore'
import type { AnswerCard } from '../shared/ipc'

describe('ContextInjectionBridge', () => {
  const sampleCapsule: ProjectCapsule = {
    projectId: 'wisey-core',
    projectName: 'Wisey AI Dictation',
    updatedAt: Date.now() - 10_000,
    lastSourceApp: 'Visual Studio Code',
    version: 1,
    architecture: {
      stack: 'TypeScript, Electron, Swift, Vitest',
      keyDecisions: [
        {
          id: 'dec-1',
          topic: 'Architecture',
          decision: 'Use UNIX domain socket daemon for AX text insertion',
          status: 'active',
          timestamp: Date.now() - 20_000
        },
        {
          id: 'dec-2',
          topic: 'Audio',
          decision: 'Deprecated legacy web audio recorder',
          status: 'superseded',
          timestamp: Date.now() - 30_000
        }
      ]
    },
    activeState: {
      currentTask: 'Implement Universal Context Injection Bridge',
      findings: 'Daemon delivers sub-15ms text insertion',
      blockers: []
    },
    constraints: ['Must run locally', 'Sub-15ms injection latency']
  }

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('Constructor & Initialization', () => {
    it('initializes with options object', () => {
      const mockList = vi.fn().mockResolvedValue([sampleCapsule])
      const mockInsert = vi.fn().mockResolvedValue({ success: true, methodUsed: 'ax', elapsedMs: 5 })
      const showCard = vi.fn()
      const voiceSend = vi.fn()

      const bridge = new ContextInjectionBridge({
        capsuleStore: { list: mockList },
        daemonClient: { insertText: mockInsert },
        showCard,
        voiceWindow: { send: voiceSend },
        autoDismissMs: 5000
      })

      expect(bridge.hasActiveSuggestion()).toBe(false)
      expect(bridge.getActiveSuggestion()).toBeNull()
    })

    it('initializes with positional arguments', () => {
      const mockList = vi.fn().mockResolvedValue([sampleCapsule])
      const mockInsert = vi.fn().mockResolvedValue({ success: true, methodUsed: 'ax', elapsedMs: 5 })
      const showCard = vi.fn()
      const voiceSend = vi.fn()

      const bridge = new ContextInjectionBridge(
        { list: mockList },
        { insertText: mockInsert },
        showCard,
        { send: voiceSend }
      )

      expect(bridge.hasActiveSuggestion()).toBe(false)
    })

    it('uses overlayWindowManager.showAnswerCard when showCard is not explicitly provided', async () => {
      const showAnswerCard = vi.fn()
      const mockList = vi.fn().mockResolvedValue([sampleCapsule])

      const bridge = new ContextInjectionBridge({
        capsuleStore: { list: mockList },
        overlayWindowManager: { showAnswerCard }
      })

      const suggested = await bridge.checkWindowFocus({
        appName: 'Google Chrome',
        url: 'https://chatgpt.com'
      })

      expect(suggested).toBe(true)
      expect(showAnswerCard).toHaveBeenCalledTimes(1)
      const shownCard = showAnswerCard.mock.calls[0]![0] as AnswerCard
      expect(shownCard.title).toContain('Wisey AI Dictation')
    })

    it('creates instance via factory function createContextInjectionBridge', () => {
      const bridge = createContextInjectionBridge()
      expect(bridge).toBeInstanceOf(ContextInjectionBridge)
    })

    it('allows updating capsuleStore dynamically via setCapsuleStore', async () => {
      const bridge = new ContextInjectionBridge()
      expect(await bridge.checkWindowFocus({ appName: 'ChatGPT' })).toBe(false)

      bridge.setCapsuleStore({ list: vi.fn().mockResolvedValue([sampleCapsule]) })
      const suggested = await bridge.checkWindowFocus({
        appName: 'ChatGPT',
        bundleId: 'com.openai.chat'
      })
      expect(suggested).toBe(true)
    })
  })

  describe('checkWindowFocus', () => {
    it('returns false when capsuleStore is missing or null', async () => {
      const bridge = new ContextInjectionBridge({ capsuleStore: null })
      const res = await bridge.checkWindowFocus({ appName: 'ChatGPT' })
      expect(res).toBe(false)
    })

    it('returns false when capsuleStore has no capsules', async () => {
      const bridge = new ContextInjectionBridge({
        capsuleStore: { list: vi.fn().mockResolvedValue([]) }
      })
      const res = await bridge.checkWindowFocus({ appName: 'ChatGPT' })
      expect(res).toBe(false)
    })

    it('returns false when capsuleStore.list throws an error', async () => {
      const log = vi.fn()
      const bridge = new ContextInjectionBridge({
        capsuleStore: {
          list: vi.fn().mockRejectedValue(new Error('Disk read failure'))
        },
        log
      })

      const res = await bridge.checkWindowFocus({ appName: 'ChatGPT' })
      expect(res).toBe(false)
      expect(log).toHaveBeenCalledWith(expect.stringContaining('Disk read failure'))
    })

    it('returns false when target is not an AI surface (e.g. Finder or Slack)', async () => {
      const showCard = vi.fn()
      const bridge = new ContextInjectionBridge({
        capsuleStore: { list: vi.fn().mockResolvedValue([sampleCapsule]) },
        showCard
      })

      const res = await bridge.checkWindowFocus({ appName: 'Finder' })
      expect(res).toBe(false)
      expect(showCard).not.toHaveBeenCalled()
      expect(bridge.hasActiveSuggestion()).toBe(false)
    })

    it('returns false when target matches capsule.lastSourceApp (anti-loop rule)', async () => {
      const showCard = vi.fn()
      const bridge = new ContextInjectionBridge({
        capsuleStore: { list: vi.fn().mockResolvedValue([sampleCapsule]) }, // lastSourceApp: 'Visual Studio Code'
        showCard
      })

      const res = await bridge.checkWindowFocus({
        appName: 'Visual Studio Code',
        bundleId: 'com.microsoft.vscode'
      })
      expect(res).toBe(false)
      expect(showCard).not.toHaveBeenCalled()
    })

    it('returns false when user is already typing in the field (> 15 characters)', async () => {
      const showCard = vi.fn()
      const bridge = new ContextInjectionBridge({
        capsuleStore: { list: vi.fn().mockResolvedValue([sampleCapsule]) },
        showCard
      })

      const res = await bridge.checkWindowFocus(
        { appName: 'ChatGPT' },
        'How do I write a binary search tree in C++?' // 42 characters
      )
      expect(res).toBe(false)
      expect(showCard).not.toHaveBeenCalled()
    })

    it('returns true and shows floating card with title, stack, decisions, and Tab hint', async () => {
      const showCard = vi.fn()
      const bridge = new ContextInjectionBridge({
        capsuleStore: { list: vi.fn().mockResolvedValue([sampleCapsule]) },
        showCard
      })

      const res = await bridge.checkWindowFocus(
        { appName: 'Google Chrome', url: 'https://claude.ai/chat' },
        'hi' // <= 15 chars
      )

      expect(res).toBe(true)
      expect(bridge.hasActiveSuggestion()).toBe(true)
      const suggestion = bridge.getActiveSuggestion()
      expect(suggestion).not.toBeNull()
      expect(suggestion?.capsule.projectName).toBe('Wisey AI Dictation')
      expect(suggestion?.targetApp).toBe('Google Chrome')

      expect(showCard).toHaveBeenCalledTimes(1)
      const card = showCard.mock.calls[0]![0] as Extract<AnswerCard, { kind: 'reply' }>
      expect(card.kind).toBe('reply')
      expect(card.id).toBe('context-suggestion-wisey-core')
      expect(card.title).toBe('💡 Context Available: [Wisey AI Dictation]')
      expect(card.text).toContain('📦 Stack: TypeScript, Electron, Swift, Vitest')
      expect(card.text).toContain('Key Decisions:')
      expect(card.text).toContain('[Architecture] Use UNIX domain socket daemon for AX text insertion')
      // Superseded decision should be excluded
      expect(card.text).not.toContain('Deprecated legacy web audio recorder')
      expect(card.text).toContain('[ Tab to Inject ]')
    })

    it('selects the most recent capsule by updatedAt if multiple capsules exist', async () => {
      const olderCapsule: ProjectCapsule = {
        ...sampleCapsule,
        projectId: 'old-project',
        projectName: 'Old Project',
        updatedAt: Date.now() - 3600_000
      }
      const newerCapsule: ProjectCapsule = {
        ...sampleCapsule,
        projectId: 'newer-project',
        projectName: 'Newer Project',
        updatedAt: Date.now() - 5000
      }

      const showCard = vi.fn()
      const bridge = new ContextInjectionBridge({
        // Return unordered list
        capsuleStore: { list: vi.fn().mockResolvedValue([olderCapsule, newerCapsule]) },
        showCard
      })

      const res = await bridge.checkWindowFocus({ appName: 'Cursor' })
      expect(res).toBe(true)
      expect(bridge.getActiveSuggestion()?.capsule.projectName).toBe('Newer Project')
      expect(showCard).toHaveBeenCalledWith(
        expect.objectContaining({
          title: '💡 Context Available: [Newer Project]'
        })
      )
    })

    it('dismisses existing suggestion if window focus moves to an ineligible target', async () => {
      const showCard = vi.fn()
      const dismissCard = vi.fn()
      const bridge = new ContextInjectionBridge({
        capsuleStore: { list: vi.fn().mockResolvedValue([sampleCapsule]) },
        showCard,
        dismissCard
      })

      // 1. Focus AI surface -> active suggestion set
      await bridge.checkWindowFocus({ appName: 'ChatGPT' })
      expect(bridge.hasActiveSuggestion()).toBe(true)

      // 2. Focus non-AI surface -> active suggestion dismissed
      const res = await bridge.checkWindowFocus({ appName: 'Finder' })
      expect(res).toBe(false)
      expect(bridge.hasActiveSuggestion()).toBe(false)
      expect(dismissCard).toHaveBeenCalled()
    })
  })

  describe('Auto-Dismiss Lifecycle', () => {
    it('automatically dismisses suggestion after 7 seconds by default', async () => {
      const dismissCard = vi.fn()
      const onDismiss = vi.fn()
      const bridge = new ContextInjectionBridge({
        capsuleStore: { list: vi.fn().mockResolvedValue([sampleCapsule]) },
        showCard: vi.fn(),
        dismissCard,
        onDismiss
      })

      await bridge.checkWindowFocus({ appName: 'ChatGPT' })
      expect(bridge.hasActiveSuggestion()).toBe(true)

      // Advance by 6.9 seconds -> still active
      vi.advanceTimersByTime(DEFAULT_AUTO_DISMISS_MS - 100)
      expect(bridge.hasActiveSuggestion()).toBe(true)
      expect(dismissCard).not.toHaveBeenCalled()

      // Advance past 7 seconds -> auto-dismissed
      vi.advanceTimersByTime(200)
      expect(bridge.hasActiveSuggestion()).toBe(false)
      expect(dismissCard).toHaveBeenCalledTimes(1)
      expect(onDismiss).toHaveBeenCalledTimes(1)
    })

    it('respects custom autoDismissMs setting', async () => {
      const dismissCard = vi.fn()
      const bridge = new ContextInjectionBridge({
        capsuleStore: { list: vi.fn().mockResolvedValue([sampleCapsule]) },
        showCard: vi.fn(),
        dismissCard,
        autoDismissMs: 3000
      })

      await bridge.checkWindowFocus({ appName: 'ChatGPT' })
      expect(bridge.hasActiveSuggestion()).toBe(true)

      vi.advanceTimersByTime(3100)
      expect(bridge.hasActiveSuggestion()).toBe(false)
      expect(dismissCard).toHaveBeenCalledTimes(1)
    })

    it('resets auto-dismiss timer when a new suggestion is shown', async () => {
      const dismissCard = vi.fn()
      const bridge = new ContextInjectionBridge({
        capsuleStore: { list: vi.fn().mockResolvedValue([sampleCapsule]) },
        showCard: vi.fn(),
        dismissCard,
        autoDismissMs: 4000
      })

      await bridge.checkWindowFocus({ appName: 'ChatGPT' })
      vi.advanceTimersByTime(3000)
      expect(bridge.hasActiveSuggestion()).toBe(true)

      // Another AI focus event re-arms the timer
      await bridge.checkWindowFocus({ appName: 'Claude' })
      vi.advanceTimersByTime(3000)
      // At this point 6000ms elapsed since first focus, but only 3000ms since second
      expect(bridge.hasActiveSuggestion()).toBe(true)

      vi.advanceTimersByTime(1100)
      expect(bridge.hasActiveSuggestion()).toBe(false)
      expect(dismissCard).toHaveBeenCalledTimes(1)
    })
  })

  describe('injectActiveContext', () => {
    it('returns failure when there is no active suggestion', async () => {
      const mockInsert = vi.fn()
      const bridge = new ContextInjectionBridge({
        daemonClient: { insertText: mockInsert }
      })

      const result = await bridge.injectActiveContext()
      expect(result).toEqual({ success: false, charactersInserted: 0 })
      expect(mockInsert).not.toHaveBeenCalled()
    })

    it('formats capsule, inserts via daemonClient, plays sound cue, and clears suggestion on success', async () => {
      let insertedContent = ''
      const mockInsert = vi.fn().mockImplementation((text: string) => {
        insertedContent = text
        return Promise.resolve({ success: true, methodUsed: 'ax', elapsedMs: 12 })
      })
      const voiceSend = vi.fn()
      const dismissCard = vi.fn()
      const showCard = vi.fn()

      const bridge = new ContextInjectionBridge({
        capsuleStore: { list: vi.fn().mockResolvedValue([sampleCapsule]) },
        daemonClient: { insertText: mockInsert },
        showCard,
        dismissCard,
        voiceWindow: { send: voiceSend }
      })

      // 1. Arm suggestion
      await bridge.checkWindowFocus({ appName: 'ChatGPT' })
      expect(bridge.hasActiveSuggestion()).toBe(true)

      // 2. Inject
      const result = await bridge.injectActiveContext()

      expect(result.success).toBe(true)
      expect(result.charactersInserted).toBe(insertedContent.length)
      expect(result.charactersInserted).toBeGreaterThan(50)

      // Verifies Markdown prompt format from aiSurfaceDetector
      expect(insertedContent).toContain('> **Project Context:** Wisey AI Dictation')
      expect(insertedContent).toContain('> **Stack:** TypeScript, Electron, Swift, Vitest')
      expect(insertedContent).toContain('### Key Architecture Decisions:')
      expect(insertedContent).toContain('Use UNIX domain socket daemon for AX text insertion')
      expect(insertedContent).toContain('### Current Task:')
      expect(insertedContent).toContain('Implement Universal Context Injection Bridge')

      // Verifies sound cue played
      expect(voiceSend).toHaveBeenCalledWith({ type: 'play-cue', cue: 'card' })

      // Verifies suggestion cleared and card dismissed
      expect(bridge.hasActiveSuggestion()).toBe(false)
      expect(dismissCard).toHaveBeenCalledTimes(1)
    })

    it('supports custom playCue callback option', async () => {
      const mockInsert = vi.fn().mockResolvedValue({ success: true, methodUsed: 'paste', elapsedMs: 8 })
      const playCue = vi.fn()

      const bridge = new ContextInjectionBridge({
        capsuleStore: { list: vi.fn().mockResolvedValue([sampleCapsule]) },
        daemonClient: { insertText: mockInsert },
        playCue
      })

      await bridge.checkWindowFocus({ appName: 'ChatGPT' })
      const result = await bridge.injectActiveContext()

      expect(result.success).toBe(true)
      expect(playCue).toHaveBeenCalledWith('card')
    })

    it('handles daemonClient.insertText returning success: false gracefully', async () => {
      const mockInsert = vi.fn().mockResolvedValue({ success: false, methodUsed: 'ax', elapsedMs: 50 })
      const voiceSend = vi.fn()

      const bridge = new ContextInjectionBridge({
        capsuleStore: { list: vi.fn().mockResolvedValue([sampleCapsule]) },
        daemonClient: { insertText: mockInsert },
        voiceWindow: { send: voiceSend }
      })

      await bridge.checkWindowFocus({ appName: 'ChatGPT' })
      const result = await bridge.injectActiveContext()

      expect(result).toEqual({ success: false, charactersInserted: 0 })
      expect(voiceSend).not.toHaveBeenCalled()
      // Active suggestion is preserved so user can retry
      expect(bridge.hasActiveSuggestion()).toBe(true)
    })

    it('handles daemonClient.insertText throwing an error gracefully', async () => {
      const log = vi.fn()
      const mockInsert = vi.fn().mockRejectedValue(new Error('Socket disconnected'))
      const voiceSend = vi.fn()

      const bridge = new ContextInjectionBridge({
        capsuleStore: { list: vi.fn().mockResolvedValue([sampleCapsule]) },
        daemonClient: { insertText: mockInsert },
        voiceWindow: { send: voiceSend },
        log
      })

      await bridge.checkWindowFocus({ appName: 'ChatGPT' })
      const result = await bridge.injectActiveContext()

      expect(result).toEqual({ success: false, charactersInserted: 0 })
      expect(voiceSend).not.toHaveBeenCalled()
      expect(log).toHaveBeenCalledWith(expect.stringContaining('Socket disconnected'))
    })
  })

  describe('dismissActiveSuggestion & dispose', () => {
    it('clears active suggestion, cancels timer, and invokes dismiss callback', async () => {
      const dismissCard = vi.fn()
      const onDismiss = vi.fn()

      const bridge = new ContextInjectionBridge({
        capsuleStore: { list: vi.fn().mockResolvedValue([sampleCapsule]) },
        dismissCard,
        onDismiss
      })

      await bridge.checkWindowFocus({ appName: 'ChatGPT' })
      expect(bridge.hasActiveSuggestion()).toBe(true)

      bridge.dismissActiveSuggestion()

      expect(bridge.hasActiveSuggestion()).toBe(false)
      expect(bridge.getActiveSuggestion()).toBeNull()
      expect(dismissCard).toHaveBeenCalledTimes(1)
      expect(onDismiss).toHaveBeenCalledTimes(1)

      // Auto dismiss timer should not fire again
      vi.advanceTimersByTime(10_000)
      expect(dismissCard).toHaveBeenCalledTimes(1)
    })

    it('calls overlayWindowManager.dismissAnswerCard when dismissCard is not provided', async () => {
      const dismissAnswerCard = vi.fn()
      const bridge = new ContextInjectionBridge({
        capsuleStore: { list: vi.fn().mockResolvedValue([sampleCapsule]) },
        overlayWindowManager: {
          showAnswerCard: vi.fn(),
          dismissAnswerCard
        }
      })

      await bridge.checkWindowFocus({ appName: 'ChatGPT' })
      bridge.dismissActiveSuggestion()

      expect(dismissAnswerCard).toHaveBeenCalledTimes(1)
    })

    it('calling dispose invokes dismissActiveSuggestion', async () => {
      const dismissCard = vi.fn()
      const bridge = new ContextInjectionBridge({
        capsuleStore: { list: vi.fn().mockResolvedValue([sampleCapsule]) },
        dismissCard
      })

      await bridge.checkWindowFocus({ appName: 'ChatGPT' })
      bridge.dispose()

      expect(bridge.hasActiveSuggestion()).toBe(false)
      expect(dismissCard).toHaveBeenCalledTimes(1)
    })

    it('is idempotent when dismissActiveSuggestion is called repeatedly', () => {
      const dismissCard = vi.fn()
      const bridge = new ContextInjectionBridge({ dismissCard })

      expect(() => {
        bridge.dismissActiveSuggestion()
        bridge.dismissActiveSuggestion()
        bridge.dispose()
      }).not.toThrow()

      expect(dismissCard).toHaveBeenCalledTimes(3)
    })
  })
})
