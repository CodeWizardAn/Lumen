import { Notification } from 'electron'

/**
 * A quiet, silent notification, like any other app's: what it is about opens only when they click it. If the system can't
 * or won't show it (an app that isn't signed is often not allowed to until they say so in System Settings), it waits in
 * Wiser's menu-bar menu instead (setUnseenNoticeKeeper). It used to open the card itself then, so an old scrap popped up
 * on screen out of nowhere (26 Nov): nothing of it appears unless they ask. Used by the morning reminder and weekly recap.
 */

/** If the system hasn't shown the notification by then (it was never allowed to, or refused), it opens directly instead. */
const SHOWN_CONFIRMATION_MS = 2_500

export interface QuietNoticeOptions {
  title: string
  body: string
  /** What the log calls it ("morning reminder"). Never put what the notice is about in it. */
  label: string
  /** They clicked it (on the notification, or on its line in the menu-bar menu). */
  onOpen: () => void
  log: (message: string) => void
}

/** Held until clicked or dismissed: a notification that is garbage collected never reports its click. */
const live = new Set<Notification>()

/** Where a notice the system didn't show waits for them: a title, and what opens when they pick it. */
let keepUnseen: (notice: { title: string; open: () => void }) => void = () => {}

export function setUnseenNoticeKeeper(keeper: (notice: { title: string; open: () => void }) => void): void {
  keepUnseen = keeper
}

export function showQuietNotice({ title, body, label, onOpen, log }: QuietNoticeOptions): void {
  let isHandled = false
  const keepInMenu = (why: string): void => {
    if (isHandled) return
    isHandled = true
    log(`${label}: ${why}, kept in the menu-bar menu instead`)
    keepUnseen({ title, open: onOpen })
  }
  if (!Notification.isSupported()) {
    keepInMenu('notifications are not available here')
    return
  }
  // Quiet: a reminder, not an alert.
  const notification = new Notification({ title, body, silent: true })
  notification.on('show', () => {
    isHandled = true
  })
  notification.on('failed', () => {
    live.delete(notification)
    keepInMenu('the system refused the notification')
  })
  notification.on('click', () => {
    isHandled = true
    live.delete(notification)
    onOpen()
  })
  notification.on('close', () => live.delete(notification))
  live.add(notification)
  notification.show()
  setTimeout(() => {
    if (isHandled) return
    live.delete(notification)
    keepInMenu('the system showed nothing')
  }, SHOWN_CONFIRMATION_MS).unref()
  log(`${label} sent`)
}
