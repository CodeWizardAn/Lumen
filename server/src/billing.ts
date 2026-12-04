import { DurableObject } from 'cloudflare:workers'

/** Payments remembered per device, so a webhook and the page reporting the same one count it once. */
const MAX_REMEMBERED_PAYMENTS = 200
const DAY_MS = 24 * 60 * 60 * 1000

const PRO_UNTIL_KEY = 'pro-until'
const PAYMENTS_KEY = 'payments'
const ACCOUNT_KEY = 'account'

/** Who this device is signed in as (account.ts): their Firebase user id, and what to call them. */
export interface LinkedAccount {
  uid: string
  email: string | null
  name: string | null
  /** When it was linked (ms). */
  at: number
}

/** Wiser Pro (payments.ts), one per device: when its Pro ends, which payments already counted towards it, and the account it is signed in to (account.ts). */
export class Billing extends DurableObject {
  async proUntil(): Promise<number> {
    return (await this.ctx.storage.get<number>(PRO_UNTIL_KEY)) ?? 0
  }

  /** Counts a payment once: Pro for `days` more, from now or from when it was due to end. */
  async grant(paymentId: string, days: number): Promise<{ proUntil: number; isNew: boolean }> {
    const payments = (await this.ctx.storage.get<string[]>(PAYMENTS_KEY)) ?? []
    const current = await this.proUntil()
    if (payments.includes(paymentId)) return { proUntil: current, isNew: false }
    const proUntil = Math.max(Date.now(), current) + days * DAY_MS
    await this.ctx.storage.put(PRO_UNTIL_KEY, proUntil)
    await this.ctx.storage.put(PAYMENTS_KEY, [...payments, paymentId].slice(-MAX_REMEMBERED_PAYMENTS))
    return { proUntil, isNew: true }
  }

  async account(): Promise<LinkedAccount | null> {
    return (await this.ctx.storage.get<LinkedAccount>(ACCOUNT_KEY)) ?? null
  }

  async linkAccount(account: LinkedAccount): Promise<void> {
    await this.ctx.storage.put(ACCOUNT_KEY, account)
  }

  async unlinkAccount(): Promise<void> {
    await this.ctx.storage.delete(ACCOUNT_KEY)
  }
}
