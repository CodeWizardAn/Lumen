import { shell } from 'electron'
import { fetchPlan, getDeviceId, signInUrl, unlinkAccount, upgradeUrl, type Plan } from './wiserServer'

/**
 * This Mac's plan on the server: whether it is Pro (server/src/payments.ts) and which account it is signed in to
 * (server/src/account.ts). Paying and signing in both happen in their browser, on Wiser's own pages; this only opens
 * them and then watches the plan, so the menu, the limit and Settings change by themselves the moment it is done.
 */

/** After the page is opened, how often to ask whether the payment came through, and for how long. */
const WATCH_EVERY_MS = 5_000
const WATCH_FOR_MS = 15 * 60_000

let plan: Plan | null = null
const listeners = new Set<(plan: Plan | null) => void>()
let watchTimer: ReturnType<typeof setInterval> | null = null

export function currentPlan(): Plan | null {
  return plan
}

/** Whether Pro can be bought now, as the server last said: false when it hasn't said, so nothing sells by default. */
export function canBuyPro(): boolean {
  return plan?.canBuy === true
}

export function onPlanChange(listener: (plan: Plan | null) => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Asks the server again; listeners hear only when something changed. */
export async function refreshPlan(): Promise<Plan | null> {
  const fresh = await fetchPlan(getDeviceId())
  if (!fresh) return plan
  const changed =
    !plan ||
    plan.pro !== fresh.pro ||
    plan.proUntil !== fresh.proUntil ||
    plan.freePerDay !== fresh.freePerDay ||
    plan.canBuy !== fresh.canBuy ||
    plan.canSignIn !== fresh.canSignIn ||
    JSON.stringify(plan.account) !== JSON.stringify(fresh.account)
  plan = fresh
  if (changed) for (const listener of listeners) listener(plan)
  return plan
}

/** Asks for the plan every few seconds until `isDone` says so, or for WATCH_FOR_MS (they may take a few minutes). */
function watchPlanUntil(isDone: (fresh: Plan | null) => boolean): void {
  if (watchTimer) clearInterval(watchTimer)
  const startedAt = Date.now()
  watchTimer = setInterval(() => {
    void refreshPlan().then((fresh) => {
      if ((isDone(fresh) || Date.now() - startedAt > WATCH_FOR_MS) && watchTimer) {
        clearInterval(watchTimer)
        watchTimer = null
      }
    })
  }, WATCH_EVERY_MS)
}

/** Opens the page to pay for Pro, and watches for the payment. */
export async function openUpgrade(log: (line: string) => void): Promise<void> {
  log('upgrade: opened the page to pay for Pro')
  await shell.openExternal(upgradeUrl(getDeviceId()))
  const wasProUntil = plan?.proUntil ?? 0
  watchPlanUntil((fresh) => {
    const paid = fresh?.pro === true && (fresh.proUntil ?? 0) > wasProUntil
    if (paid) log(`upgrade: Pro until ${new Date(fresh.proUntil!).toDateString()}`)
    return paid
  })
}

/** Whether signing in is switched on, as the server last said: false when it hasn't said. */
export function canSignIn(): boolean {
  return plan?.canSignIn === true
}

/** Opens the page to sign in with Google, and watches for the account to appear. */
export async function openSignIn(log: (line: string) => void): Promise<void> {
  log('account: opened the page to sign in')
  await shell.openExternal(signInUrl(getDeviceId()))
  watchPlanUntil((fresh) => {
    if (fresh?.account) log('account: signed in')
    return fresh?.account != null
  })
}

/** Signs this Mac out, then reads the plan again so everything shows it. */
export async function signOut(log: (line: string) => void): Promise<void> {
  const done = await unlinkAccount(getDeviceId())
  log(done ? 'account: signed out' : "account: couldn't reach the server to sign out")
  await refreshPlan()
}
