import { DurableObject } from 'cloudflare:workers'

interface UsageWindow {
  startedAtMs: number
  count: number
}

const USAGE_WINDOW_KEY = 'window'
const BLOCKED_UNTIL_KEY = 'blocked-until'

/**
 * Counts uses of one thing (a device, a network address, the whole day) in a
 * fixed time window. One Durable Object per counter name, so counts are exact
 * even when requests arrive at the same moment. Forgets itself when the window
 * ends, so stale counters don't pile up.
 */
export class UsageLimiter extends DurableObject {
  /** Counts one use, unless `limit` uses already happened in the current window. */
  async tryConsume(limit: number, windowMs: number): Promise<{ allowed: boolean; retryAfterSeconds: number; used: number }> {
    const now = Date.now()
    let usageWindow = await this.ctx.storage.get<UsageWindow>(USAGE_WINDOW_KEY)
    if (!usageWindow || now - usageWindow.startedAtMs >= windowMs) {
      usageWindow = { startedAtMs: now, count: 0 }
      await this.ctx.storage.setAlarm(now + windowMs)
    }

    if (usageWindow.count >= limit) {
      return { allowed: false, retryAfterSeconds: Math.ceil((usageWindow.startedAtMs + windowMs - now) / 1000), used: usageWindow.count }
    }
    usageWindow.count += 1
    await this.ctx.storage.put(USAGE_WINDOW_KEY, usageWindow)
    // Seconds until the window starts over, so the app can say when more questions come.
    return { allowed: true, retryAfterSeconds: Math.ceil((usageWindow.startedAtMs + windowMs - now) / 1000), used: usageWindow.count }
  }

  /** How many uses the current window has had, without counting one (0 when it has ended or never started). */
  async used(windowMs: number): Promise<number> {
    const usageWindow = await this.ctx.storage.get<UsageWindow>(USAGE_WINDOW_KEY)
    return usageWindow && Date.now() - usageWindow.startedAtMs < windowMs ? usageWindow.count : 0
  }

  /** Marks the thing as unavailable (e.g. a model out of quota) until `untilMs`. */
  async blockUntil(untilMs: number): Promise<void> {
    await this.ctx.storage.put(BLOCKED_UNTIL_KEY, untilMs)
    await this.ctx.storage.setAlarm(untilMs)
  }

  /** When the block set by blockUntil ends; 0 if there is none. */
  async blockedUntil(): Promise<number> {
    return (await this.ctx.storage.get<number>(BLOCKED_UNTIL_KEY)) ?? 0
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll()
  }
}
