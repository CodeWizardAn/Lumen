import { afterEach, describe, expect, it, vi } from 'vitest'
import { consumeFreePicture, consumeFreeQuestion, createOrder, hmacHex, paymentWebhook, paymentsOpen, payPage, pictureAllowance, sameSignature, verifyPayment, type PaymentsEnv } from './payments'

const DEVICE = '0b1c2d3e-4f50-4612-8a7b-9c0d1e2f3a4b'
const KEY_ID = 'rzp_test_example'
const KEY_SECRET = 'not-a-real-secret'
const WEBHOOK_SECRET = 'webhook-secret-for-tests'

/** A device's Pro, kept in memory as the Billing Durable Object keeps it. */
function fakeEnv(overrides: Partial<PaymentsEnv> = {}) {
  const proUntil = new Map<string, number>()
  const counted = new Map<string, Set<string>>()
  const usage = new Map<string, number>()
  const env = {
    RAZORPAY_KEY_ID: KEY_ID,
    RAZORPAY_KEY_SECRET: KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
    PRO_PRICE_PAISE: '19900',
    PRO_DAYS: '30',
    FREE_QUESTIONS_PER_DAY: '2',
    FREE_DIAGRAMS_PER_DAY: '2',
    FREE_3D_PER_DAY: '1',
    BILLING: {
      idFromName: (name: string) => name,
      get: (device: string) => ({
        proUntil: async () => proUntil.get(device) ?? 0,
        grant: async (paymentId: string, days: number) => {
          const seen = counted.get(device) ?? new Set<string>()
          if (seen.has(paymentId)) return { proUntil: proUntil.get(device) ?? 0, isNew: false }
          seen.add(paymentId)
          counted.set(device, seen)
          const until = Math.max(Date.now(), proUntil.get(device) ?? 0) + days * 86_400_000
          proUntil.set(device, until)
          return { proUntil: until, isNew: true }
        }
      })
    },
    USAGE: {
      idFromName: (name: string) => name,
      get: (name: string) => ({
        used: async () => usage.get(name) ?? 0,
        tryConsume: async (limit: number) => {
          const used = usage.get(name) ?? 0
          if (used >= limit) return { allowed: false, retryAfterSeconds: 3600, used }
          usage.set(name, used + 1)
          return { allowed: true, retryAfterSeconds: 3600, used: used + 1 }
        }
      })
    },
    ...overrides
  } as unknown as PaymentsEnv
  return { env, proUntil }
}

/** Razorpay's API as far as these routes use it: making an order and reading it back. */
function fakeRazorpay(order: { amount: number; device: string | null }) {
  const calls: Array<{ url: string; body: unknown; auth: string | null }> = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(init.body as string) : null, auth: new Headers(init?.headers).get('authorization') })
      if (init?.method === 'POST') return Response.json({ id: 'order_123', amount: order.amount, currency: 'INR' })
      return Response.json({ id: 'order_123', amount: order.amount, notes: order.device ? { device: order.device } : {} })
    })
  )
  return calls
}

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://wiser.test${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) })

afterEach(() => vi.unstubAllGlobals())

describe('signing', () => {
  it("is HMAC-SHA256 in hex, as Razorpay signs", async () => {
    // RFC 4231-style check value for this key and message.
    expect(await hmacHex('key', 'The quick brown fox jumps over the lazy dog')).toBe('f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8')
    expect(sameSignature('abc', 'abc')).toBe(true)
    expect(sameSignature('abc', 'abd')).toBe(false)
    expect(sameSignature('abc', 'abcd')).toBe(false)
  })
})

describe('paying for Pro', () => {
  it('makes an order at the price set on the server, with the device on it, and never shows the key secret', async () => {
    const { env } = fakeEnv()
    const calls = fakeRazorpay({ amount: 19900, device: DEVICE })
    const response = await createOrder(post('/v1/payments/order', { device: DEVICE, amount: 100 }), env)
    expect(await response.json()).toEqual({ order_id: 'order_123', amount: 19900, currency: 'INR', key_id: KEY_ID })
    expect(calls[0]?.body).toMatchObject({ amount: 19900, currency: 'INR', notes: { device: DEVICE } })
    expect(calls[0]?.auth).toBe(`Basic ${btoa(`${KEY_ID}:${KEY_SECRET}`)}`)
    const page = await payPage(new URL(`https://wiser.test/pay?device=${DEVICE}`), env).text()
    expect(page).toContain('₹199')
    expect(page).not.toContain(KEY_SECRET)
  })

  it('makes the device Pro for 30 days only when the signature matches', async () => {
    const { env, proUntil } = fakeEnv()
    fakeRazorpay({ amount: 19900, device: DEVICE })
    const forged = await verifyPayment(post('/v1/payments/verify', { razorpay_order_id: 'order_123', razorpay_payment_id: 'pay_1', razorpay_signature: 'f'.repeat(64) }), env)
    expect(forged.status).toBe(400)
    expect(proUntil.get(DEVICE)).toBeUndefined()

    const signature = await hmacHex(KEY_SECRET, 'order_123|pay_1')
    const paid = await verifyPayment(post('/v1/payments/verify', { razorpay_order_id: 'order_123', razorpay_payment_id: 'pay_1', razorpay_signature: signature }), env)
    expect(paid.status).toBe(200)
    const days = ((proUntil.get(DEVICE) ?? 0) - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(29.9)
    expect(days).toBeLessThanOrEqual(30)
  })

  it('never counts an order under the price, one with no device, or missing details', async () => {
    const { env, proUntil } = fakeEnv()
    const signature = await hmacHex(KEY_SECRET, 'order_123|pay_1')
    fakeRazorpay({ amount: 100, device: DEVICE })
    expect((await verifyPayment(post('/v1/payments/verify', { razorpay_order_id: 'order_123', razorpay_payment_id: 'pay_1', razorpay_signature: signature }), env)).status).toBe(400)
    fakeRazorpay({ amount: 19900, device: null })
    expect((await verifyPayment(post('/v1/payments/verify', { razorpay_order_id: 'order_123', razorpay_payment_id: 'pay_1', razorpay_signature: signature }), env)).status).toBe(400)
    expect((await verifyPayment(post('/v1/payments/verify', { razorpay_order_id: 'order_123' }), env)).status).toBe(400)
    expect(proUntil.size).toBe(0)
  })

  it("counts a payment once, whether the page or Razorpay's webhook reports it first", async () => {
    const { env, proUntil } = fakeEnv()
    fakeRazorpay({ amount: 19900, device: DEVICE })
    const event = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_1', order_id: 'order_123' } } } })
    expect((await paymentWebhook(post('/v1/payments/webhook', event, { 'x-razorpay-signature': 'nope' }), env)).status).toBe(400)
    expect(proUntil.size).toBe(0)
    await paymentWebhook(post('/v1/payments/webhook', event, { 'x-razorpay-signature': await hmacHex(WEBHOOK_SECRET, event) }), env)
    const afterWebhook = proUntil.get(DEVICE)
    expect(afterWebhook).toBeGreaterThan(Date.now())
    const signature = await hmacHex(KEY_SECRET, 'order_123|pay_1')
    await verifyPayment(post('/v1/payments/verify', { razorpay_order_id: 'order_123', razorpay_payment_id: 'pay_1', razorpay_signature: signature }), env)
    expect(proUntil.get(DEVICE)).toBe(afterWebhook)
  })

  it('says payments are not set up, rather than failing, without the keys', async () => {
    const { env } = fakeEnv({ RAZORPAY_KEY_ID: undefined, RAZORPAY_KEY_SECRET: undefined })
    expect(payPage(new URL(`https://wiser.test/pay?device=${DEVICE}`), env).status).toBe(503)
    expect((await createOrder(post('/v1/payments/order', { device: DEVICE }), env)).status).toBe(503)
    expect(payPage(new URL('https://wiser.test/pay?device=nope'), fakeEnv().env).status).toBe(400)
  })

  it('sells nothing while payments are switched off, even with the keys set', async () => {
    const { env } = fakeEnv({ PAYMENTS: 'off' })
    expect(paymentsOpen(env)).toBe(false)
    expect(paymentsOpen(fakeEnv().env)).toBe(true)
    expect(payPage(new URL(`https://wiser.test/pay?device=${DEVICE}`), env).status).toBe(503)
    expect((await createOrder(post('/v1/payments/order', { device: DEVICE }), env)).status).toBe(503)
  })
})

describe('the free day', () => {
  it('counts free questions up to the limit, and never counts a Pro device', async () => {
    const { env, proUntil } = fakeEnv()
    expect(await consumeFreeQuestion(env, DEVICE)).toMatchObject({ pro: false, allowed: true, used: 1, limit: 2 })
    expect(await consumeFreeQuestion(env, DEVICE)).toMatchObject({ allowed: true, used: 2 })
    expect(await consumeFreeQuestion(env, DEVICE)).toMatchObject({ allowed: false })
    proUntil.set(DEVICE, Date.now() + 86_400_000)
    expect(await consumeFreeQuestion(env, DEVICE)).toEqual({ pro: true })
  })
})

describe('free pictures', () => {
  it('draws one 3D model and two diagrams a day on the free plan, and any number on Pro', async () => {
    const { env, proUntil } = fakeEnv()
    expect(await pictureAllowance(env, DEVICE)).toEqual({ left: { diagram: 2, scene: 1 }, limit: { diagram: 2, scene: 1 } })
    expect(await consumeFreePicture(env, DEVICE, 'scene')).toBe(true)
    expect(await consumeFreePicture(env, DEVICE, 'scene')).toBe(false)
    expect(await consumeFreePicture(env, DEVICE, 'diagram')).toBe(true)
    expect((await pictureAllowance(env, DEVICE))?.left).toEqual({ diagram: 1, scene: 0 })
    proUntil.set(DEVICE, Date.now() + 86_400_000)
    expect(await pictureAllowance(env, DEVICE)).toBeNull()
  })
})

describe('testing with the limits off', () => {
  it('counts nothing and limits nothing, without making the device Pro', async () => {
    const { env, proUntil } = fakeEnv({ FREE_LIMITS: 'off' })
    for (let ask = 0; ask < 5; ask += 1) expect(await consumeFreeQuestion(env, DEVICE)).toEqual({ pro: true })
    expect(await pictureAllowance(env, DEVICE)).toBeNull()
    expect(proUntil.size).toBe(0)
  })
})
