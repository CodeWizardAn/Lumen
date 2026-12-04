import type { Billing, LinkedAccount } from './billing'
import { DEVICE_ID, htmlPage } from './payments'

/**
 * Signing in to Wiser with Google, through Firebase Authentication.
 *
 * Like paying (payments.ts), it happens in their browser: the app opens /signin?device=…, the page signs them in with
 * Firebase's own Google button, and sends the ID token Firebase hands it to /v1/account/link. Here the token is checked
 * the way Firebase's Admin SDK checks it (its signature against Google's published keys, made for this project, by
 * Firebase, not expired) and only then is the device linked to that account. The app watches the device's plan and
 * sees the account appear.
 *
 * Everything it needs is public: FIREBASE_API_KEY, FIREBASE_AUTH_DOMAIN and FIREBASE_PROJECT_ID are the web config
 * Firebase shows for a web app (wrangler.toml vars, not secrets). SIGN_IN = "off" hides it; it is also off until those
 * three are set. The Worker's own domain must be in Firebase → Authentication → Settings → Authorized domains.
 */

export interface AccountEnv {
  BILLING: DurableObjectNamespace<Billing>
  FIREBASE_API_KEY?: string
  FIREBASE_AUTH_DOMAIN?: string
  FIREBASE_PROJECT_ID?: string
  /** "off" hides signing in. */
  SIGN_IN?: string
}

/** What the app is told about who is signed in. */
export interface AccountSummary {
  email: string | null
  name: string | null
}

/** Google's public keys for Firebase ID tokens, as JWKs (the same keys as the x509 list the Admin SDK reads). */
const FIREBASE_KEYS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
/** The Firebase web SDK the page loads (the compat build: plain scripts, no bundler). */
const FIREBASE_SDK = 'https://www.gstatic.com/firebasejs/10.12.2'
/** Clocks differ a little; a token "issued" this far in the future still counts. */
const CLOCK_SKEW_S = 60
const MAX_TOKEN_CHARS = 4096

export function signInOpen(env: AccountEnv): env is AccountEnv & { FIREBASE_API_KEY: string; FIREBASE_AUTH_DOMAIN: string; FIREBASE_PROJECT_ID: string } {
  return env.SIGN_IN?.trim().toLowerCase() !== 'off' && Boolean(env.FIREBASE_API_KEY && env.FIREBASE_AUTH_DOMAIN && env.FIREBASE_PROJECT_ID)
}

const billingOf = (env: AccountEnv, deviceId: string): DurableObjectStub<Billing> => env.BILLING.get(env.BILLING.idFromName(deviceId))

/** Who this device is signed in as, or null. */
export async function accountOf(env: AccountEnv, deviceId: string): Promise<AccountSummary | null> {
  const account = await billingOf(env, deviceId).account()
  return account ? { email: account.email, name: account.name } : null
}

// ---------- checking a Firebase ID token ----------

interface FirebaseClaims {
  sub: string
  email: string | null
  name: string | null
}

type KeySource = () => Promise<JsonWebKey[]>

const fromBase64Url = (text: string): Uint8Array => {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=')
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
}
const jsonPart = (text: string): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(fromBase64Url(text)))
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Google's current keys; Cloudflare keeps a copy for an hour (they change every few days, with overlap). */
export const googleKeys: KeySource = async () => {
  const response = await fetch(FIREBASE_KEYS_URL, { cf: { cacheTtl: 3600, cacheEverything: true } } as RequestInit)
  if (!response.ok) return []
  const body = (await response.json().catch(() => null)) as { keys?: JsonWebKey[] } | null
  return body?.keys ?? []
}

/**
 * The account an ID token proves, or null if it proves nothing: the checks Firebase documents for verifying ID tokens
 * with a third-party JWT library (firebase.google.com/docs/auth/admin/verify-id-tokens).
 */
export async function verifyFirebaseIdToken(token: string, projectId: string, keys: KeySource = googleKeys, nowMs = Date.now()): Promise<FirebaseClaims | null> {
  if (token.length > MAX_TOKEN_CHARS) return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [headerText, payloadText, signatureText] = parts as [string, string, string]
  const header = jsonPart(headerText)
  const payload = jsonPart(payloadText)
  if (!header || !payload || header['alg'] !== 'RS256' || typeof header['kid'] !== 'string') return null

  const now = Math.floor(nowMs / 1000)
  const number = (key: string): number => (typeof payload[key] === 'number' ? (payload[key] as number) : NaN)
  const sub = payload['sub']
  if (payload['aud'] !== projectId || payload['iss'] !== `https://securetoken.google.com/${projectId}`) return null
  if (!(number('exp') > now) || !(number('iat') <= now + CLOCK_SKEW_S) || !(number('auth_time') <= now + CLOCK_SKEW_S)) return null
  if (typeof sub !== 'string' || sub.length === 0 || sub.length > 128) return null

  const jwk = (await keys()).find((key) => (key as { kid?: string }).kid === header['kid'])
  if (!jwk) return null
  try {
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])
    const isSigned = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, fromBase64Url(signatureText), new TextEncoder().encode(`${headerText}.${payloadText}`))
    if (!isSigned) return null
  } catch {
    return null
  }
  const text = (key: string, max: number): string | null => (typeof payload[key] === 'string' && payload[key] ? (payload[key] as string).slice(0, max) : null)
  return { sub, email: text('email', 320), name: text('name', 120) }
}

// ---------- the routes ----------

/** JSON for inside a <script>: nothing in it can end the script early. */
const scriptJson = (value: unknown): string => JSON.stringify(value).replace(/</g, '\\u003c')

/** GET /signin?device=…: the page they sign in on, in their browser. */
export function signInPage(url: URL, env: AccountEnv): Response {
  const deviceId = url.searchParams.get('device') ?? ''
  if (!DEVICE_ID.test(deviceId)) return htmlPage('Open this from Wiser', '<p>Open it from Wiser: Settings → General → Sign in.</p>', 400)
  if (!signInOpen(env)) return htmlPage('Signing in is not set up yet', '<p>Signing in is not switched on yet. Wiser works fully without it.</p>', 503)
  const config = { apiKey: env.FIREBASE_API_KEY, authDomain: env.FIREBASE_AUTH_DOMAIN, projectId: env.FIREBASE_PROJECT_ID }
  return htmlPage(
    'Sign in to Wiser',
    `<p class="lede">So Wiser knows it's you on any Mac you use it on.</p>
    <button id="google" type="button">Continue with Google</button>
    <p id="status" role="status"></p>
    <p class="small">Wiser gets your name and email from Google, nothing else. Your history, scraps and dictations stay on your Mac.</p>
    <script src="${FIREBASE_SDK}/firebase-app-compat.js"></script>
    <script src="${FIREBASE_SDK}/firebase-auth-compat.js"></script>
    <script>
      const device = ${scriptJson(deviceId)}
      firebase.initializeApp(${scriptJson(config)})
      const button = document.getElementById('google')
      const status = document.getElementById('status')
      const say = (text, isError) => { status.textContent = text; status.className = isError ? 'error' : '' }
      button.addEventListener('click', async () => {
        button.disabled = true
        say('Opening Google…')
        try {
          const result = await firebase.auth().signInWithPopup(new firebase.auth.GoogleAuthProvider())
          say('Signing you in…')
          const idToken = await result.user.getIdToken()
          const response = await fetch('/v1/account/link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ device, idToken }) })
          const body = await response.json().catch(() => ({}))
          if (!response.ok) throw new Error(body.error || "Couldn't sign you in.")
          await firebase.auth().signOut()
          button.hidden = true
          say('Signed in as ' + (body.email || body.name || 'you') + '. You can close this and go back to Wiser.')
        } catch (error) {
          button.disabled = false
          const cancelled = error && (error.code === 'auth/popup-closed-by-user' || error.code === 'auth/cancelled-popup-request')
          say(cancelled ? 'Signing in was cancelled.' : (error && error.message) || "Couldn't sign you in. Try again.", !cancelled)
        }
      })
    </script>`
  )
}

/** POST /v1/account/link { device, idToken }: signs the device in, once the token checks out. */
export async function linkAccount(request: Request, env: AccountEnv, keys: KeySource = googleKeys): Promise<Response> {
  if (!signInOpen(env)) return Response.json({ error: 'Signing in is not set up yet.' }, { status: 503 })
  const body = (await request.json().catch(() => null)) as { device?: unknown; idToken?: unknown } | null
  const deviceId = typeof body?.device === 'string' ? body.device : ''
  const idToken = typeof body?.idToken === 'string' ? body.idToken : ''
  if (!DEVICE_ID.test(deviceId) || !idToken) return Response.json({ error: 'Open this page from Wiser.' }, { status: 400 })
  const claims = await verifyFirebaseIdToken(idToken, env.FIREBASE_PROJECT_ID, keys)
  if (!claims) return Response.json({ error: "Google's sign-in couldn't be checked. Try again." }, { status: 401 })
  const account: LinkedAccount = { uid: claims.sub, email: claims.email, name: claims.name, at: Date.now() }
  await billingOf(env, deviceId).linkAccount(account)
  console.log(`account: a device signed in (${claims.email ? 'with an email' : 'no email'})`)
  return Response.json({ email: account.email, name: account.name })
}

/** POST /v1/account/unlink { device }: signs the device out. */
export async function unlinkAccount(request: Request, env: AccountEnv): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { device?: unknown } | null
  const deviceId = typeof body?.device === 'string' ? body.device : ''
  if (!DEVICE_ID.test(deviceId)) return Response.json({ error: 'bad device id' }, { status: 400 })
  await billingOf(env, deviceId).unlinkAccount()
  return new Response(null, { status: 204 })
}
