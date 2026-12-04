import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnswerCard } from '../shared/ipc'
import { clickAt } from './clickAt'
import {
  createApprovalCard,
  ScreenActions,
} from './screenActions'

const shortcutHandlers = new Map<string, () => void>()

vi.mock('electron', () => ({
  screen: {
    getCursorScreenPoint: vi.fn(() => ({ x: 100, y: 100 })),
  },
  globalShortcut: {
    register: vi.fn((key: string, callback: () => void) => {
      shortcutHandlers.set(key, callback)
      return true
    }),
    unregister: vi.fn((key: string) => {
      shortcutHandlers.delete(key)
    }),
    isRegistered: vi.fn((key: string) => shortcutHandlers.has(key)),
  },
  shell: {
    openExternal: vi.fn().mockResolvedValue(undefined),
  },
}))

vi.mock('./clickAt', () => ({
  clickAt: vi.fn().mockResolvedValue(undefined),
}))

describe('screenActions', () => {
  let logMessages: string[]
  let shownCards: AnswerCard[]
  let screenActions: ScreenActions

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    shortcutHandlers.clear()
    logMessages = []
    shownCards = []
    screenActions = new ScreenActions(
      (msg) => logMessages.push(msg),
      (card) => shownCards.push(card)
    )
  })

  afterEach(() => {
    screenActions.cancel()
    vi.useRealTimers()
  })

  describe('createApprovalCard', () => {
    it('asks the model\'s own question, in the app it is about, and says how to answer', () => {
      const card = createApprovalCard('Send the email to Rahul now?', 'Mail')
      expect(card.kind).toBe('reply')
      expect(card.title).toBe('Send the email to Rahul now?')
      expect(card.text).toBe('In Mail. Space to go ahead · Esc to stop.')
    })

    it('leaves the app out when it is not known', () => {
      expect(createApprovalCard('Pay ₹1,240 for this cab?').text).toBe('Space to go ahead · Esc to stop.')
    })
  })

  describe('Tier 1 actions (1.2s halo grace period)', () => {
    it('executes click after 1.2s grace period without interruption', async () => {
      const beforeClick = vi.fn()
      const clickPromise = screenActions.clickAfterGrace({ x: 200, y: 300 }, 'Submit Form', 1, beforeClick)

      // Before grace period ends, click has not occurred
      await vi.advanceTimersByTimeAsync(600)
      expect(beforeClick).not.toHaveBeenCalled()
      expect(clickAt).not.toHaveBeenCalled()

      // Advance through grace period (1200ms) + settle time (300ms)
      await vi.advanceTimersByTimeAsync(900)
      const didClick = await clickPromise

      expect(didClick).toBe(true)
      expect(beforeClick).toHaveBeenCalledTimes(1)
      expect(clickAt).toHaveBeenCalledWith({ x: 200, y: 300 }, 1)
      expect(shownCards).toHaveLength(0) // No Tier 2 approval card shown
    })

    it('cancels Tier 1 click when user presses Escape during grace period', async () => {
      const beforeClick = vi.fn()
      const clickPromise = screenActions.clickAfterGrace({ x: 150, y: 250 }, 'Close Dialog', 1, beforeClick)

      await vi.advanceTimersByTimeAsync(400)
      expect(shortcutHandlers.has('Escape')).toBe(true)

      // User presses Escape
      shortcutHandlers.get('Escape')?.()
      const didClick = await clickPromise

      expect(didClick).toBe(false)
      expect(beforeClick).not.toHaveBeenCalled()
      expect(clickAt).not.toHaveBeenCalled()
      expect(shortcutHandlers.has('Escape')).toBe(false)
    })

    it('supports double-click on Tier 1 actions', async () => {
      const beforeClick = vi.fn()
      const clickPromise = screenActions.clickAfterGrace({ x: 100, y: 100 }, 'Open folder', 2, beforeClick)

      await vi.advanceTimersByTimeAsync(1600)
      const didClick = await clickPromise

      expect(didClick).toBe(true)
      expect(clickAt).toHaveBeenCalledWith({ x: 100, y: 100 }, 2)
    })

    it('cancels Tier 1 click when screenActions.cancel() is invoked', async () => {
      const clickPromise = screenActions.clickAfterGrace({ x: 100, y: 100 }, 'Copy link', 1, () => {})

      await vi.advanceTimersByTimeAsync(200)
      screenActions.cancel()

      const didClick = await clickPromise
      expect(didClick).toBe(false)
      expect(clickAt).not.toHaveBeenCalled()
    })
  })

  describe('a step that waits for their yes', () => {
    it('shows the question and waits, however long, until they answer', async () => {
      const answer = screenActions.askFirst('Delete this repository?', 'GitHub Desktop')
      await vi.advanceTimersByTimeAsync(5000)
      expect(shownCards.map((card) => card.title)).toEqual(['Delete this repository?'])
      expect(shortcutHandlers.has('Space')).toBe(true)
      expect(shortcutHandlers.has('Escape')).toBe(true)
      expect(screenActions.hasPendingApproval()).toBe(true)
      shortcutHandlers.get('Space')?.()
      expect(await answer).toBe(true)
      expect(shortcutHandlers.has('Space')).toBe(false)
      expect(shortcutHandlers.has('Escape')).toBe(false)
    })

    it('is a no on Escape', async () => {
      const answer = screenActions.askFirst('Pay ₹99 now?')
      shortcutHandlers.get('Escape')?.()
      expect(await answer).toBe(false)
      expect(screenActions.hasPendingApproval()).toBe(false)
    })

    it('is a no when a new question cancels it', async () => {
      const answer = screenActions.askFirst('Post this to LinkedIn?')
      screenActions.cancel()
      expect(await answer).toBe(false)
      expect(shortcutHandlers.has('Space')).toBe(false)
    })

    it('can be answered from the card itself', async () => {
      const yes = screenActions.askFirst('Book this cab?')
      expect(screenActions.approvePendingAction()).toBe(true)
      expect(await yes).toBe(true)
      const no = screenActions.askFirst('Transfer ₹500 to Priya?')
      expect(screenActions.abortPendingAction()).toBe(true)
      expect(await no).toBe(false)
    })

    it('decides nothing from the words on a button: an ordinary click never stops to ask', async () => {
      const clicked = screenActions.clickAfterGrace({ x: 10, y: 20 }, 'Delete draft', 1, () => {}, { appName: 'Mail' })
      await vi.advanceTimersByTimeAsync(2000)
      expect(await clicked).toBe(true)
      expect(shownCards).toHaveLength(0)
      expect(clickAt).toHaveBeenCalledWith({ x: 10, y: 20 }, 1)
    })
  })
})
