import { describe, expect, it } from 'vitest'
import { availableModels, noteOverloaded, noteQuotaExhausted, noteSlowStart, type ModelCooldownEnv } from './modelCooldown'

/** A stand-in for the Durable Object namespace that remembers what each model was blocked until. */
function fakeEnv(): ModelCooldownEnv {
  const blocked = new Map<string, number>()
  return {
    USAGE: {
      idFromName: (name: string) => name,
      get: (id: string) => ({
        blockUntil: async (untilMs: number) => void blocked.set(id, untilMs),
        blockedUntil: async () => blocked.get(id) ?? 0
      })
    }
  } as unknown as ModelCooldownEnv
}

describe('model cooldown', () => {
  it('skips a model that was slow to start, and keeps the rest in order', async () => {
    const env = fakeEnv()
    await noteSlowStart(env, 'slow-a')
    expect(await availableModels(env, ['slow-a', 'ok-b', 'ok-c'])).toEqual(['ok-b', 'ok-c'])
  })

  it('tries every model when all of them are cooling down', async () => {
    const env = fakeEnv()
    await noteSlowStart(env, 'slow-d')
    await noteSlowStart(env, 'slow-e')
    expect(await availableModels(env, ['slow-d', 'slow-e'])).toEqual(['slow-d', 'slow-e'])
  })

  it('does not cut a daily-quota block short with a slow-start one', async () => {
    const env = fakeEnv()
    await noteQuotaExhausted(env, 'quota-f', 'Quota exceeded ... PerDay ...')
    const blockedUntil = await env.USAGE.get(env.USAGE.idFromName('model-cooldown:quota-f')).blockedUntil()
    await noteSlowStart(env, 'quota-f')
    expect(await env.USAGE.get(env.USAGE.idFromName('model-cooldown:quota-f')).blockedUntil()).toBe(blockedUntil)
  })

  it('skips a model that said it was overloaded', async () => {
    const env = fakeEnv()
    await noteOverloaded(env, 'busy-g')
    expect(await availableModels(env, ['busy-g', 'ok-h'])).toEqual(['ok-h'])
  })
})
