import { describe, expect, it, vi } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'
import type { AnswerCard } from '../shared/ipc'

// The menu is read as the template it is built from.
vi.mock('electron', () => ({ Menu: { buildFromTemplate: (items: MenuItemConstructorOptions[]) => items }, nativeImage: {} }))
vi.mock('./voicePreference', () => ({ ENGLISH_VOICES: [] }))
vi.mock('./motionPreference', () => ({ MOTION_PREFERENCES: [] }))
vi.mock('./pushToTalk', () => ({ PUSH_TO_TALK_LABEL: '⌃⌥', DICTATION_LABEL: 'right ⌥' }))
const { buildTrayMenu } = await import('./trayMenu')

const noop = (): void => undefined
const menuWith = (shelf: {
  canBuyPro?: boolean
  proLabel?: string | null
  usageLabel?: string | null
  card?: AnswerCard
  account?: { signedInAs: string | null; onSignIn: () => void } | null
}): MenuItemConstructorOptions[] =>
  buildTrayMenu(
    { hasAccessibilityPermission: true, hasScreenRecordingPermission: true, lastCaptureSummary: null },
    noop,
    noop,
    noop,
    { current: 'odysseus' as never, onChoose: noop },
    { texts: [], onCopy: noop, unheardCount: 0, onWriteDownMissed: noop },
    noop,
    {
      todaysCards: shelf.card ? [{ at: Date.UTC(2026, 10, 30, 9), card: shelf.card }] : [],
      onShowCard: noop,
      onClearCards: noop,
      buddyOpacity: 1,
      onChooseBuddyOpacity: noop,
      motion: 'system',
      onChooseMotion: noop,
      onOpenHistory: noop,
      onOpenSettings: noop,
      onOpenScrapbook: noop,
      isKeepingHistory: true,
      onToggleKeepingHistory: noop,
      askShortcutLabel: '⌃⇧Space',
      onAskSilently: noop,
      usageLabel: shelf.usageLabel ?? null,
      proLabel: shelf.proLabel ?? null,
      canBuyPro: shelf.canBuyPro ?? false,
      onUpgrade: noop,
      account: shelf.account ?? null,
      waitingNotices: [],
      updateLabel: null,
      onOpenUpdate: noop
    }
  ) as unknown as MenuItemConstructorOptions[]

const labels = (items: MenuItemConstructorOptions[]): string[] =>
  items.flatMap((item) => [item.label ?? '', ...(Array.isArray(item.submenu) ? labels(item.submenu) : [])])

describe('the menu bar menu', () => {
  it('offers Pro only while it is on sale', () => {
    expect(labels(menuWith({ canBuyPro: false }))).not.toContain('Upgrade to Pro…')
    expect(labels(menuWith({ canBuyPro: true }))).toContain('Upgrade to Pro…')
    expect(labels(menuWith({ canBuyPro: false, usageLabel: 'Free questions today: 3 / 10' }))).toContain('Free questions today: 3 / 10')
    expect(labels(menuWith({ canBuyPro: true, proLabel: 'Wiser Pro until 29 Dec' }))).not.toContain('Upgrade to Pro…')
  })

  it('offers signing in only once it is switched on, and then says who is signed in', () => {
    expect(labels(menuWith({ account: null })).some((label) => label.startsWith('Sign'))).toBe(false)
    expect(labels(menuWith({ account: { signedInAs: null, onSignIn: noop } }))).toContain('Sign in with Google…')
    expect(labels(menuWith({ account: { signedInAs: 'you@example.com', onSignIn: noop } }))).toContain('Signed in as you@example.com')
  })

  it("names today's cards as the cards themselves do", () => {
    const card = { kind: 'steps', title: "Bernoulli's principle", steps: [], answer: null } as unknown as AnswerCard
    expect(labels(menuWith({ card })).find((label) => label.includes('Bernoulli'))).toMatch(/Steps · Bernoulli's principle$/)
  })

  it('never puts two separators together or starts with one', () => {
    for (const shelf of [{}, { canBuyPro: true }, { proLabel: 'Wiser Pro until 29 Dec' }, { usageLabel: 'Free questions today: 3 / 10' }]) {
      const items = menuWith(shelf)
      expect(items[0]!.type).not.toBe('separator')
      items.forEach((item, index) => {
        if (index > 0 && item.type === 'separator') expect(items[index - 1]!.type).not.toBe('separator')
      })
    }
  })
})
