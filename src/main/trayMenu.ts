import { Menu, nativeImage, type MenuItemConstructorOptions, type NativeImage } from 'electron'
import { DICTATION_LABEL, PUSH_TO_TALK_LABEL } from './pushToTalk'
import type { AnswerCard, MotionPreference } from '../shared/ipc'
import type { KeptCard } from './cardHistory'
import { CARD_KIND_NAMES } from '../shared/activity'
import { MOTION_PREFERENCES } from './motionPreference'
import { ENGLISH_VOICES, type EnglishVoice } from './voicePreference'

export interface TrayStatus {
  hasAccessibilityPermission: boolean
  hasScreenRecordingPermission: boolean
  lastCaptureSummary: string | null
}

export interface VoiceChoice {
  current: EnglishVoice
  onChoose: (voice: EnglishVoice) => void
}

/** Shown in the menu up to this length; the whole text is what gets copied. */
const RECENT_DICTATION_LABEL_CHARACTERS = 60

export interface RecentDictations {
  /** Newest first. */
  texts: string[]
  onCopy: (text: string) => void
  /** Phrases that couldn't be heard, kept so they can be heard again. */
  unheardCount: number
  onWriteDownMissed: () => void
}

/** The card shelf and the buddy's look, from the tray. */
export interface ShelfAndBuddy {
  /** Today's cards, newest first. */
  todaysCards: KeptCard[]
  onShowCard: (card: AnswerCard) => void
  onClearCards: () => void
  /** How visible the cursor buddy is: 1, 0.6 or 0.3. */
  buddyOpacity: number
  onChooseBuddyOpacity: (opacity: number) => void
  /** Follow the system's Reduce motion, always animate, or always keep still. */
  motion: MotionPreference
  onChooseMotion: (motion: MotionPreference) => void
  /** Opens the Hub window: activity & settings. */
  onOpenHistory: () => void
  /** Opens the Hub window straight into the Settings dialog. */
  onOpenSettings: () => void
  /** Opens the Hub window on the Scrapbook: what they asked Wiser to remember. */
  onOpenScrapbook: () => void
  /** Whether new activity is being recorded (tray → Keep history). */
  isKeepingHistory: boolean
  onToggleKeepingHistory: () => void
  /** e.g. "⌃⇧Space": the silent, typed way to ask. */
  askShortcutLabel: string
  onAskSilently: () => void
  /** Opens the ~/Documents/Wiser/Projects folder in Finder */
  onOpenProjects?: () => void
  /** "Free questions today: 5 / 15", once an answer has said. */
  usageLabel: string | null
  /** "Wiser Pro until 29 Dec" on a Pro Mac; null offers Upgrade to Pro instead. */
  proLabel: string | null
  /** Whether Pro is on sale: until it is, the menu offers no upgrade (what the free day has left still shows). */
  canBuyPro: boolean
  onUpgrade: () => void
  /** Signing in, once it is switched on: who this Mac is signed in as (null: not yet), and the way to sign in. */
  account: { signedInAs: string | null; onSignIn: () => void } | null
  /** Reminders the system didn't show as notifications (quietNotice.ts), newest first: picked here, they open. */
  waitingNotices: Array<{ title: string; open: () => void }>
  /** "Wiser 0.5.0 is out: download…", when a newer version is out. */
  updateLabel: string | null
  onOpenUpdate: () => void
}

const SHELF_LABEL_CHARACTERS = 48
/**
 * The menu bar's menu, built around the three things Wiser is for (docs/walkthrough-design.md, "Hide extras"): asking
 * and being shown how, dictating, and remembering. Anything that needs them first (setup, a reminder, an update) comes
 * above those; everything else Wiser can do stays one level down, under More, and in the Hub. Nothing is removed.
 */
export function buildTrayMenu(
  status: TrayStatus,
  onOpenSetup: () => void,
  onStopSpeaking: () => void,
  onQuit: () => void,
  voiceChoice: VoiceChoice,
  recentDictations: RecentDictations,
  onOpenTour: () => void,
  shelfAndBuddy: ShelfAndBuddy
): Menu {
  const menuItems: MenuItemConstructorOptions[] = []

  // What needs them first.
  if (!status.hasAccessibilityPermission || !status.hasScreenRecordingPermission) {
    menuItems.push({ label: '⚠ Finish setting up Wiser…', click: onOpenSetup })
  }
  for (const notice of shelfAndBuddy.waitingNotices) {
    const title = notice.title.replace(/\s+/g, ' ').trim()
    menuItems.push({ label: `🔔 ${title.length > SHELF_LABEL_CHARACTERS ? `${title.slice(0, SHELF_LABEL_CHARACTERS)}…` : title}`, click: notice.open })
  }
  if (shelfAndBuddy.updateLabel) menuItems.push({ label: shelfAndBuddy.updateLabel, click: shelfAndBuddy.onOpenUpdate })
  if (menuItems.length) menuItems.push({ type: 'separator' })

  const { todaysCards } = shelfAndBuddy
  menuItems.push(
    // Ask, and be shown how.
    { label: `Ask: hold ${PUSH_TO_TALK_LABEL}`, enabled: false },
    { label: 'Say "how do I…" and Wiser lights the way', enabled: false },
    { label: `Type a question…   ${shelfAndBuddy.askShortcutLabel}`, click: shelfAndBuddy.onAskSilently },
    { type: 'separator' },
    // Dictate.
    { label: `Dictate: hold ${DICTATION_LABEL}, double-tap for hands-free`, enabled: false },
    ...(recentDictations.unheardCount > 0
      ? [{ label: `Write down what Wiser missed (${recentDictations.unheardCount})`, click: recentDictations.onWriteDownMissed }]
      : []),
    {
      label: 'Recent dictations',
      enabled: recentDictations.texts.length > 0,
      submenu: recentDictations.texts.map(
        (text): MenuItemConstructorOptions => ({
          label: text.length > RECENT_DICTATION_LABEL_CHARACTERS ? `${text.slice(0, RECENT_DICTATION_LABEL_CHARACTERS).replace(/\s+/g, ' ')}…` : text.replace(/\s+/g, ' '),
          toolTip: 'Copy',
          click: () => recentDictations.onCopy(text)
        })
      )
    },
    { type: 'separator' },
    // Remember.
    { label: `Remember: hold ${PUSH_TO_TALK_LABEL} and say "save this"`, enabled: false },
    { label: 'Open Scrapbook…', click: shelfAndBuddy.onOpenScrapbook },
    { type: 'separator' },
    // Pro, or the way to it once it is on sale, with what the free day has left.
    ...(shelfAndBuddy.proLabel
      ? [{ label: shelfAndBuddy.proLabel, enabled: false }, { type: 'separator' as const }]
      : shelfAndBuddy.canBuyPro
        ? [{ label: 'Upgrade to Pro…', click: shelfAndBuddy.onUpgrade }, ...(shelfAndBuddy.usageLabel ? [{ label: shelfAndBuddy.usageLabel, enabled: false }] : []), { type: 'separator' as const }]
        : shelfAndBuddy.usageLabel
          ? [{ label: shelfAndBuddy.usageLabel, enabled: false }, { type: 'separator' as const }]
          : []),
    { label: 'Open Wiser Hub…', click: shelfAndBuddy.onOpenHistory },
    { label: 'Settings…', click: shelfAndBuddy.onOpenSettings },
    {
      label: 'More',
      submenu: [
        {
          label: "Today's cards",
          enabled: todaysCards.length > 0,
          submenu: [
            ...todaysCards.map((kept): MenuItemConstructorOptions => {
              const time = new Date(kept.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
              const title = kept.card.title.replace(/\$+/g, '').replace(/\s+/g, ' ').trim()
              const shortTitle = title.length > SHELF_LABEL_CHARACTERS ? `${title.slice(0, SHELF_LABEL_CHARACTERS)}…` : title
              return { label: `${time}  ${CARD_KIND_NAMES[kept.card.kind]} · ${shortTitle}`, toolTip: 'Show it again', click: () => shelfAndBuddy.onShowCard(kept.card) }
            }),
            { type: 'separator' },
            { label: 'Clear card history', click: shelfAndBuddy.onClearCards }
          ]
        },
        ...(shelfAndBuddy.onOpenProjects ? [{ label: 'Open Project Capsules…', click: shelfAndBuddy.onOpenProjects }] : []),
        ...(shelfAndBuddy.account
          ? [
              shelfAndBuddy.account.signedInAs
                ? { label: `Signed in as ${shelfAndBuddy.account.signedInAs}`, enabled: false }
                : { label: 'Sign in with Google…', click: shelfAndBuddy.account.onSignIn }
            ]
          : []),
        {
          label: 'Quick preferences',
          submenu: [
            { label: 'Voice', enabled: false },
            ...ENGLISH_VOICES.map(
              (voice): MenuItemConstructorOptions => ({
                label: voice.label,
                type: 'radio',
                checked: voice.name === voiceChoice.current,
                click: () => voiceChoice.onChoose(voice.name)
              })
            ),
            { type: 'separator' },
            { label: 'Cursor indicator', enabled: false },
            ...[
              { label: 'Full', opacity: 1 },
              { label: 'Subtle', opacity: 0.6 },
              { label: 'Faint', opacity: 0.3 }
            ].map(
              (choice): MenuItemConstructorOptions => ({
                label: choice.label,
                type: 'radio',
                checked: Math.abs(choice.opacity - shelfAndBuddy.buddyOpacity) < 0.01,
                click: () => shelfAndBuddy.onChooseBuddyOpacity(choice.opacity)
              })
            ),
            { type: 'separator' },
            { label: 'Motion', enabled: false },
            ...MOTION_PREFERENCES.map(
              (choice): MenuItemConstructorOptions => ({
                label: choice.label,
                type: 'radio',
                checked: choice.name === shelfAndBuddy.motion,
                click: () => shelfAndBuddy.onChooseMotion(choice.name)
              })
            ),
            { type: 'separator' },
            { label: 'Keep history on this Mac', type: 'checkbox', checked: shelfAndBuddy.isKeepingHistory, click: shelfAndBuddy.onToggleKeepingHistory }
          ]
        },
        { type: 'separator' },
        ...(status.lastCaptureSummary ? [{ label: `Last screen sent: ${status.lastCaptureSummary}`, enabled: false }] : []),
        { label: 'Take the 60-second tour…', click: onOpenTour },
        { label: 'Setup and permissions…', click: onOpenSetup }
      ]
    },
    { label: 'Stop talking', click: onStopSpeaking },
    { type: 'separator' },
    { label: 'Quit Wiser', click: onQuit }
  )
  return Menu.buildFromTemplate(menuItems)
}

/**
 * Draws the tray icon in code so there are no asset files to keep in sync:
 * a ring with a dot, i.e. the buddy next to your cursor.
 * macOS gets a black template image (the OS recolors it for light/dark menu
 * bars); Windows gets a colored icon that reads on light and dark taskbars.
 */
export function createTrayIcon(): NativeImage {
  const isMac = process.platform === 'darwin'
  const pointSize = 16
  const scaleFactor = 2
  const pixelSize = pointSize * scaleFactor
  const [red, green, blue] = isMac ? [0, 0, 0] : [58, 130, 246]

  const center = (pixelSize - 1) / 2
  const ringOuterRadius = pixelSize * 0.47
  const ringInnerRadius = pixelSize * 0.34
  const dotRadius = pixelSize * 0.17
  // Bitmap byte order is BGRA.
  const bitmap = Buffer.alloc(pixelSize * pixelSize * 4)

  for (let pixelY = 0; pixelY < pixelSize; pixelY++) {
    for (let pixelX = 0; pixelX < pixelSize; pixelX++) {
      const distanceFromCenter = Math.hypot(pixelX - center, pixelY - center)
      const ringCoverage = Math.min(
        clampToUnit(ringOuterRadius - distanceFromCenter + 0.5),
        clampToUnit(distanceFromCenter - ringInnerRadius + 0.5)
      )
      const dotCoverage = clampToUnit(dotRadius - distanceFromCenter + 0.5)
      const coverage = Math.max(ringCoverage, dotCoverage)

      // Skia bitmaps are premultiplied: each color channel is scaled by alpha.
      const byteOffset = (pixelY * pixelSize + pixelX) * 4
      bitmap[byteOffset] = Math.round(blue * coverage)
      bitmap[byteOffset + 1] = Math.round(green * coverage)
      bitmap[byteOffset + 2] = Math.round(red * coverage)
      bitmap[byteOffset + 3] = Math.round(coverage * 255)
    }
  }

  const trayIcon = nativeImage.createFromBitmap(bitmap, { width: pixelSize, height: pixelSize, scaleFactor })
  if (isMac) trayIcon.setTemplateImage(true)
  return trayIcon
}

function clampToUnit(value: number): number {
  return Math.min(1, Math.max(0, value))
}
