import type { UsageLimiter } from './usageLimiter'

/**
 * Models that just said "out of quota", so the next questions skip straight to
 * one that works instead of paying a failed round trip first. Stored in a
 * Durable Object per model (every Worker instance sees it; on workers.dev the
 * Cache API stores nothing), with this instance's memory in front of it.
 */

export interface ModelCooldownEnv {
  USAGE: DurableObjectNamespace<UsageLimiter>
}

/** Gemini's free tier has per-day and per-minute quotas; a daily one won't come back soon. */
const DAILY_QUOTA_COOLDOWN_MS = 60 * 60 * 1000
const MIN_COOLDOWN_MS = 60 * 1000
/** A model that sat silent past the start timeout is overloaded; it usually stays so for a few minutes. */
const SLOW_START_COOLDOWN_MS = 2 * 60 * 1000
/**
 * A model that answered "overloaded, try again later" (Gemini's 503 "high demand"). It was asked again by every
 * question while it stayed so, and four such models in a row cost one answer 14 s (live, 25 Nov) before one answered.
 */
const OVERLOADED_COOLDOWN_MS = 90 * 1000
/** How long this instance trusts what it last read about a model. */
const MEMORY_TTL_MS = 30 * 1000

const remembered = new Map<string, { blockedUntilMs: number; readAtMs: number }>()

function cooldownStore(env: ModelCooldownEnv, model: string): DurableObjectStub<UsageLimiter> {
  return env.USAGE.get(env.USAGE.idFromName(`model-cooldown:${model}`))
}

/** Remembers a 429 from `model`; `errorBody` says which quota ran out and when to retry. */
export async function noteQuotaExhausted(env: ModelCooldownEnv, model: string, errorBody: string): Promise<void> {
  const retryDelaySeconds = Number(/"retryDelay":\s*"(\d+(?:\.\d+)?)s"/.exec(errorBody)?.[1] ?? 0)
  const cooldownMs = /PerDay/i.test(errorBody) ? DAILY_QUOTA_COOLDOWN_MS : Math.max(MIN_COOLDOWN_MS, retryDelaySeconds * 1000)
  await blockModel(env, model, cooldownMs, 'out of quota')
}

/** Remembers that `model` hadn't started answering in time, so the next questions don't each wait for it. */
export async function noteSlowStart(env: ModelCooldownEnv, model: string): Promise<void> {
  await blockModel(env, model, SLOW_START_COOLDOWN_MS, 'slow to start')
}

/** Remembers that `model` answered it was overloaded or down, so the next questions start with one that isn't. */
export async function noteOverloaded(env: ModelCooldownEnv, model: string): Promise<void> {
  await blockModel(env, model, OVERLOADED_COOLDOWN_MS, 'overloaded')
}

async function blockModel(env: ModelCooldownEnv, model: string, cooldownMs: number, reason: string): Promise<void> {
  const blockedUntilMs = Date.now() + cooldownMs
  // A short block must never cut a longer one short (an hour-long daily quota).
  if ((remembered.get(model)?.blockedUntilMs ?? 0) >= blockedUntilMs) return
  remembered.set(model, { blockedUntilMs, readAtMs: Date.now() })
  console.log(`models: ${model} ${reason}, skipping it for ${Math.round(cooldownMs / 1000)} s`)
  await cooldownStore(env, model)
    .blockUntil(blockedUntilMs)
    .catch((error: unknown) => console.error('models: could not remember the cooldown', error))
}

/** `models` in order, minus any cooling down (unless that leaves none: then try them all anyway). */
export async function availableModels(env: ModelCooldownEnv, models: string[]): Promise<string[]> {
  const now = Date.now()
  const blockedUntil = await Promise.all(
    models.map(async (model) => {
      const memory = remembered.get(model)
      if (memory && now - memory.readAtMs < MEMORY_TTL_MS) return memory.blockedUntilMs
      const blockedUntilMs = await cooldownStore(env, model).blockedUntil().catch(() => 0)
      remembered.set(model, { blockedUntilMs, readAtMs: now })
      return blockedUntilMs
    })
  )
  const available = models.filter((_, index) => blockedUntil[index]! <= now)
  return available.length > 0 ? available : models
}
