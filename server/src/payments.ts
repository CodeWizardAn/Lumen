import type { Billing } from './billing'
import type { UsageLimiter } from './usageLimiter'

/**
 * Wiser Pro, paid with Razorpay Standard Checkout (razorpay.com/docs/payments/payment-gateway/web-integration/standard).
 *
 * The app opens /pay?device=… in their browser. That page asks this server for an order (the price is set here, never
 * by the page), opens Razorpay's checkout on it, and sends the three things checkout hands back to /verify, where the
 * signature is checked with the key secret. Only a payment whose signature matches makes the device Pro, for PRO_DAYS
 * from now or from when its Pro was due to end. Razorpay's webhook (payment.captured) does the same, so a payment
 * still counts when the page was closed before it could report back. The same payment never counts twice.
 *
 * The keys live on the Worker as secrets (npx wrangler secret put RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET /
 * RAZORPAY_WEBHOOK_SECRET); the key secret never reaches a page. Without them, /pay says payments are not set up.
 *
 * Free devices get FREE_QUESTIONS_PER_DAY questions a day, and FREE_DIAGRAMS_PER_DAY diagrams and FREE_3D_PER_DAY 3D
 * models drawn; Pro devices skip those counts. A walkthrough's next steps are not counted: a walkthrough is one
 * question. Dictation is never counted against the free day.
 */

export interface PaymentsEnv {
  BILLING: DurableObjectNamespace<Billing>
  USAGE: DurableObjectNamespace<UsageLimiter>
  RAZORPAY_KEY_ID?: string
  RAZORPAY_KEY_SECRET?: string
  RAZORPAY_WEBHOOK_SECRET?: string
  /** What Pro costs, in paise ("19900" is ₹199). */
  PRO_PRICE_PAISE?: string
  /** How long one payment keeps a device Pro. */
  PRO_DAYS?: string
  /** Questions a free device can ask in a day. */
  FREE_QUESTIONS_PER_DAY?: string
  /** Diagrams and 3D models a free device gets drawn in a day. */
  FREE_DIAGRAMS_PER_DAY?: string
  FREE_3D_PER_DAY?: string
  /** "off" while testing: every device is treated as unlimited (no counts, no cards), without being made Pro. */
  FREE_LIMITS?: string
  /** "off" until Pro is sold: the app offers no upgrade and no new order is made. A payment already made still counts. */
  PAYMENTS?: string
}

export const DEVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const RAZORPAY_API = 'https://api.razorpay.com/v1'
const DAY_MS = 24 * 60 * 60 * 1000
/** Razorpay's smallest order. */
const MIN_AMOUNT_PAISE = 100
const DEFAULT_PRICE_PAISE = 19_900
const DEFAULT_PRO_DAYS = 30
const DEFAULT_FREE_QUESTIONS = 10
const DEFAULT_FREE_DIAGRAMS = 2
const DEFAULT_FREE_3D = 1
const numberOr = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

const priceOf = (env: PaymentsEnv): number => Math.max(MIN_AMOUNT_PAISE, Math.round(numberOr(env.PRO_PRICE_PAISE, DEFAULT_PRICE_PAISE)))
const proDaysOf = (env: PaymentsEnv): number => numberOr(env.PRO_DAYS, DEFAULT_PRO_DAYS)
/** Whether the free day's limits apply at all (FREE_LIMITS = "off" turns them off for testing). */
export const freeLimitsOn = (env: PaymentsEnv): boolean => env.FREE_LIMITS?.trim().toLowerCase() !== 'off'
export const freeQuestionsOf = (env: PaymentsEnv): number => numberOr(env.FREE_QUESTIONS_PER_DAY, DEFAULT_FREE_QUESTIONS)

const billingOf = (env: PaymentsEnv, deviceId: string): DurableObjectStub<Billing> => env.BILLING.get(env.BILLING.idFromName(deviceId))

/** Whether Pro can be bought now: switched on (PAYMENTS) and the Razorpay keys are set. */
export function paymentsOpen(env: PaymentsEnv): env is PaymentsEnv & { RAZORPAY_KEY_ID: string; RAZORPAY_KEY_SECRET: string } {
  return env.PAYMENTS?.trim().toLowerCase() !== 'off' && isConfigured(env)
}

function isConfigured(env: PaymentsEnv): env is PaymentsEnv & { RAZORPAY_KEY_ID: string; RAZORPAY_KEY_SECRET: string } {
  return Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET)
}

function razorpayAuth(env: { RAZORPAY_KEY_ID: string; RAZORPAY_KEY_SECRET: string }): string {
  return `Basic ${btoa(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`)}`
}

/** HMAC-SHA256 of `message` with `secret`, as lowercase hex: how Razorpay signs a payment and a webhook. */
export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Equal strings, compared without stopping at the first difference (a signature is never guessed a character at a time). */
export function sameSignature(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let difference = 0
  for (let index = 0; index < a.length; index += 1) difference |= a.charCodeAt(index) ^ b.charCodeAt(index)
  return difference === 0
}

/** Whether this device is Pro now, and until when. */
export async function planOf(env: PaymentsEnv, deviceId: string): Promise<{ pro: boolean; proUntil: number | null }> {
  const proUntil = await billingOf(env, deviceId).proUntil()
  return { pro: proUntil > Date.now(), proUntil: proUntil > Date.now() ? proUntil : null }
}

/**
 * Counts a free question for today; Pro devices are not counted. `used`/`limit` say how many are left; `allowed`
 * false means today's are used up.
 */
export async function consumeFreeQuestion(
  env: PaymentsEnv,
  deviceId: string
): Promise<{ pro: true } | { pro: false; allowed: boolean; used: number; limit: number; resetsInMinutes: number }> {
  if (!freeLimitsOn(env) || (await planOf(env, deviceId)).pro) return { pro: true }
  const limit = freeQuestionsOf(env)
  const usage = await env.USAGE.get(env.USAGE.idFromName(`free-day:${deviceId}`)).tryConsume(limit, DAY_MS)
  return { pro: false, allowed: usage.allowed, used: usage.used, limit, resetsInMinutes: Math.ceil(usage.retryAfterSeconds / 60) }
}

/** The pictures Wiser draws, each with its own free allowance a day. */
export type PictureKind = 'diagram' | 'scene'

const pictureLimitsOf = (env: PaymentsEnv): Record<PictureKind, number> => ({
  diagram: numberOr(env.FREE_DIAGRAMS_PER_DAY, DEFAULT_FREE_DIAGRAMS),
  scene: numberOr(env.FREE_3D_PER_DAY, DEFAULT_FREE_3D)
})
const pictureCounter = (env: PaymentsEnv, deviceId: string, kind: PictureKind) => env.USAGE.get(env.USAGE.idFromName(`free-${kind}:${deviceId}`))

/** How many free pictures of each kind are left today (Pro: no limit, null). Read without using one. */
export async function pictureAllowance(env: PaymentsEnv, deviceId: string): Promise<{ left: Record<PictureKind, number>; limit: Record<PictureKind, number> } | null> {
  if (!freeLimitsOn(env) || (await planOf(env, deviceId)).pro) return null
  const limit = pictureLimitsOf(env)
  const [diagrams, scenes] = await Promise.all([pictureCounter(env, deviceId, 'diagram').used(DAY_MS), pictureCounter(env, deviceId, 'scene').used(DAY_MS)])
  return { left: { diagram: Math.max(0, limit.diagram - diagrams), scene: Math.max(0, limit.scene - scenes) }, limit }
}

/** Counts a free picture being drawn; false when today's of that kind are used up (Pro devices never call this). */
export async function consumeFreePicture(env: PaymentsEnv, deviceId: string, kind: PictureKind): Promise<boolean> {
  return (await pictureCounter(env, deviceId, kind).tryConsume(pictureLimitsOf(env)[kind], DAY_MS)).allowed
}

// ---------- the routes ----------

/** GET /pay?device=…: the page they pay on, in their browser. */
export function payPage(url: URL, env: PaymentsEnv): Response {
  const deviceId = url.searchParams.get('device') ?? ''
  if (!DEVICE_ID.test(deviceId)) return htmlPage('Open this from Wiser', '<p>Open it from Wiser: menu bar → Upgrade to Pro.</p>', 400)
  if (!paymentsOpen(env)) return htmlPage('Payments are not set up yet', '<p>Payments are not switched on yet. Please try again later.</p>', 503)
  const rupees = (priceOf(env) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })
  const days = proDaysOf(env)
  return htmlPage(
    'Wiser Pro',
    `<p class="lede">Unlimited questions, walkthroughs and memory, for ${days} days.</p>
    <p class="price">₹${rupees}</p>
    <button id="pay" type="button">Pay ₹${rupees}</button>
    <p id="status" role="status"></p>
    <p class="small">UPI, cards and more, through Razorpay. One payment, no auto-renewal: pay again when you want more days.</p>
    <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
    <script>
      const device = ${JSON.stringify(deviceId)}
      const button = document.getElementById('pay')
      const status = document.getElementById('status')
      const say = (text, isError) => { status.textContent = text; status.className = isError ? 'error' : '' }
      const post = (path, body) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (response) => ({ ok: response.ok, body: await response.json().catch(() => ({})) }))
      button.addEventListener('click', async () => {
        button.disabled = true
        say('Starting checkout…')
        const order = await post('/v1/payments/order', { device }).catch(() => null)
        if (!order || !order.ok) { button.disabled = false; return say((order && order.body.error) || "Couldn't start the payment. Try again.", true) }
        const checkout = new Razorpay({
          key: order.body.key_id,
          order_id: order.body.order_id,
          amount: order.body.amount,
          currency: order.body.currency,
          name: 'Wiser',
          description: 'Wiser Pro, ${days} days',
          theme: { color: '#1f1f1f' },
          handler: async (paid) => {
            say('Confirming your payment…')
            const verified = await post('/v1/payments/verify', paid).catch(() => null)
            if (verified && verified.ok) {
              button.hidden = true
              say('You are Pro until ' + new Date(verified.body.proUntil).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) + '. You can close this and go back to Wiser.')
            } else {
              button.disabled = false
              say((verified && verified.body.error) || "We couldn't confirm the payment. If money left your account, it will be sorted within a few minutes.", true)
            }
          },
          modal: { ondismiss: () => { button.disabled = false; say('Payment cancelled. Nothing was charged.') } }
        })
        checkout.on('payment.failed', (failure) => { button.disabled = false; say((failure.error && failure.error.description) || 'The payment failed. Nothing was charged.', true) })
        checkout.open()
        say('')
      })
    </script>`
  )
}

/** POST /v1/payments/order { device }: an order for Pro at the price set here. */
export async function createOrder(request: Request, env: PaymentsEnv): Promise<Response> {
  if (!paymentsOpen(env)) return Response.json({ error: 'Payments are not set up yet.' }, { status: 503 })
  const body = (await request.json().catch(() => null)) as { device?: unknown } | null
  const deviceId = typeof body?.device === 'string' ? body.device : ''
  if (!DEVICE_ID.test(deviceId)) return Response.json({ error: 'Open this from Wiser.' }, { status: 400 })
  const amount = priceOf(env)
  const response = await fetch(`${RAZORPAY_API}/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: razorpayAuth(env) },
    // The device rides on the order itself, so whatever reports the payment, the order says whose it is.
    body: JSON.stringify({ amount, currency: 'INR', receipt: `wiser-${Date.now()}`, notes: { device: deviceId } })
  }).catch(() => null)
  if (!response) return Response.json({ error: "Couldn't reach Razorpay. Try again." }, { status: 500 })
  if (response.status === 401) {
    console.error('payments: Razorpay refused the keys (401)')
    return Response.json({ error: 'Payments are misconfigured.' }, { status: 401 })
  }
  if (!response.ok) {
    console.error(`payments: order failed: ${response.status} ${(await response.text()).slice(0, 200)}`)
    return Response.json({ error: "Couldn't start the payment. Try again." }, { status: 500 })
  }
  const order = (await response.json()) as { id: string; amount: number; currency: string }
  console.log(`payments: order ${order.id} for ${order.amount} ${order.currency}`)
  return Response.json({ order_id: order.id, amount: order.amount, currency: order.currency, key_id: env.RAZORPAY_KEY_ID })
}

/** POST /v1/payments/verify { razorpay_order_id, razorpay_payment_id, razorpay_signature }: Pro, only when it is signed. */
export async function verifyPayment(request: Request, env: PaymentsEnv): Promise<Response> {
  if (!isConfigured(env)) return Response.json({ error: 'Payments are not set up yet.' }, { status: 503 })
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const orderId = typeof body?.['razorpay_order_id'] === 'string' ? body['razorpay_order_id'] : ''
  const paymentId = typeof body?.['razorpay_payment_id'] === 'string' ? body['razorpay_payment_id'] : ''
  const signature = typeof body?.['razorpay_signature'] === 'string' ? body['razorpay_signature'] : ''
  if (!orderId || !paymentId || !signature) return Response.json({ error: 'Missing payment details.' }, { status: 400 })
  const expected = await hmacHex(env.RAZORPAY_KEY_SECRET, `${orderId}|${paymentId}`)
  if (!sameSignature(expected, signature)) {
    console.error(`payments: signature mismatch for ${paymentId}; not counted`)
    return Response.json({ error: "We couldn't confirm that payment." }, { status: 400 })
  }
  const granted = await grantForOrder(env, orderId, paymentId)
  return granted ? Response.json({ ok: true, proUntil: granted.proUntil }) : Response.json({ error: "We couldn't confirm that payment." }, { status: 400 })
}

/** POST /v1/payments/webhook: Razorpay's own word that a payment was captured, signed with the webhook secret. */
export async function paymentWebhook(request: Request, env: PaymentsEnv): Promise<Response> {
  if (!isConfigured(env) || !env.RAZORPAY_WEBHOOK_SECRET) return new Response('not set up', { status: 503 })
  const raw = await request.text()
  const expected = await hmacHex(env.RAZORPAY_WEBHOOK_SECRET, raw)
  if (!sameSignature(expected, request.headers.get('x-razorpay-signature') ?? '')) {
    console.error('payments: webhook signature mismatch; ignored')
    return new Response('bad signature', { status: 400 })
  }
  const event = JSON.parse(raw) as { event?: string; payload?: { payment?: { entity?: { id?: string; order_id?: string } } } }
  const payment = event.payload?.payment?.entity
  if ((event.event === 'payment.captured' || event.event === 'order.paid') && payment?.id && payment.order_id) {
    await grantForOrder(env, payment.order_id, payment.id)
  }
  // Anything else is acknowledged, so Razorpay doesn't keep sending it.
  return new Response(null, { status: 200 })
}

/** The order, read back from Razorpay: whose it is and that it was for the full price. Then the device is Pro. */
async function grantForOrder(env: PaymentsEnv & { RAZORPAY_KEY_ID?: string; RAZORPAY_KEY_SECRET?: string }, orderId: string, paymentId: string): Promise<{ proUntil: number } | null> {
  if (!isConfigured(env)) return null
  const response = await fetch(`${RAZORPAY_API}/orders/${encodeURIComponent(orderId)}`, { headers: { authorization: razorpayAuth(env) } }).catch(() => null)
  if (!response?.ok) {
    console.error(`payments: couldn't read order ${orderId} (${response?.status ?? 'unreachable'})`)
    return null
  }
  const order = (await response.json()) as { amount?: number; notes?: { device?: unknown } }
  const deviceId = typeof order.notes?.device === 'string' ? order.notes.device : ''
  if (!DEVICE_ID.test(deviceId) || (order.amount ?? 0) < priceOf(env)) {
    console.error(`payments: order ${orderId} has no device or is under the price; not counted`)
    return null
  }
  const { proUntil, isNew } = await billingOf(env, deviceId).grant(paymentId, proDaysOf(env))
  console.log(`payments: ${paymentId} ${isNew ? 'made a device Pro' : 'was already counted'} until ${new Date(proUntil).toISOString()}`)
  return { proUntil }
}

export function htmlPage(title: string, body: string, status = 200): Response {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  :root { color-scheme: light dark; --ink: #1f1f1f; --soft: #6b6b6b; --page: #f5f4f0; --card: #fff; }
  @media (prefers-color-scheme: dark) { :root { --ink: #f2f2f2; --soft: #a3a3a3; --page: #161616; --card: #222; } }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--page); color: var(--ink); font: 16px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  main { width: min(420px, calc(100vw - 32px)); padding: 32px; border-radius: 18px; background: var(--card); box-shadow: 0 0 0 0.5px rgba(0,0,0,.12), 0 12px 40px rgba(0,0,0,.08); }
  h1 { margin: 0 0 6px; font-size: 26px; }
  .lede, .small { color: var(--soft); }
  .small { font-size: 13px; }
  .price { margin: 18px 0; font-size: 34px; font-weight: 700; }
  button { width: 100%; padding: 13px; border: 0; border-radius: 999px; background: var(--ink); color: var(--page); font: inherit; font-weight: 600; cursor: pointer; }
  button:disabled { opacity: .5; cursor: default; }
  #status { min-height: 1.5em; }
  .error { color: #d93025; }
</style></head><body><main><h1>${title}</h1>${body}</main></body></html>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8' } }
  )
}
