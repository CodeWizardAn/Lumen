import { describe, expect, it } from 'vitest'
import { accountOf, linkAccount, signInOpen, signInPage, unlinkAccount, verifyFirebaseIdToken, type AccountEnv } from './account'
import type { LinkedAccount } from './billing'

const DEVICE = '0b1c2d3e-4f50-4612-8a7b-9c0d1e2f3a4b'
const PROJECT = 'wiser-test'
const NOW = Date.UTC(2026, 10, 30, 12)
const nowS = Math.floor(NOW / 1000)

/** A key pair standing in for Google's, and tokens signed with it the way Firebase signs them. */
const pair = (await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
  true,
  ['sign', 'verify']
)) as CryptoKeyPair
const publicJwk = { ...((await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey), kid: 'key-1', alg: 'RS256', use: 'sig' } as JsonWebKey
const keys = async (): Promise<JsonWebKey[]> => [publicJwk]

const base64Url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const part = (value: unknown): string => base64Url(new TextEncoder().encode(JSON.stringify(value)))

async function token(claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}): Promise<string> {
  const unsigned = `${part({ alg: 'RS256', kid: 'key-1', typ: 'JWT', ...header })}.${part({
    iss: `https://securetoken.google.com/${PROJECT}`,
    aud: PROJECT,
    sub: 'uid-123',
    email: 'someone@example.com',
    name: 'Someone',
    iat: nowS - 10,
    auth_time: nowS - 10,
    exp: nowS + 3600,
    ...claims
  })}`
  const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(unsigned)))
  return `${unsigned}.${base64Url(signature)}`
}

function fakeEnv(overrides: Partial<AccountEnv> = {}) {
  const accounts = new Map<string, LinkedAccount>()
  const env = {
    FIREBASE_API_KEY: 'public-web-key',
    FIREBASE_AUTH_DOMAIN: `${PROJECT}.firebaseapp.com`,
    FIREBASE_PROJECT_ID: PROJECT,
    BILLING: {
      idFromName: (name: string) => name,
      get: (device: string) => ({
        account: async () => accounts.get(device) ?? null,
        linkAccount: async (account: LinkedAccount) => void accounts.set(device, account),
        unlinkAccount: async () => void accounts.delete(device)
      })
    },
    ...overrides
  } as unknown as AccountEnv
  return { env, accounts }
}

const post = (path: string, body: unknown) =>
  new Request(`https://wiser.test${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

describe("checking Firebase's ID token", () => {
  it('accepts a token Google signed for this project, and reads who it is', async () => {
    expect(await verifyFirebaseIdToken(await token(), PROJECT, keys, NOW)).toEqual({ sub: 'uid-123', email: 'someone@example.com', name: 'Someone' })
  })

  it('refuses one for another project, from another issuer, expired, from the future or with no user', async () => {
    for (const claims of [
      { aud: 'someone-else' },
      { iss: 'https://securetoken.google.com/someone-else' },
      { exp: nowS - 1 },
      { iat: nowS + 600 },
      { auth_time: nowS + 600 },
      { sub: '' }
    ]) {
      expect(await verifyFirebaseIdToken(await token(claims), PROJECT, keys, NOW)).toBeNull()
    }
  })

  it('refuses one signed by an unknown key, with another algorithm, changed after signing, or not a token at all', async () => {
    expect(await verifyFirebaseIdToken(await token({}, { kid: 'key-2' }), PROJECT, keys, NOW)).toBeNull()
    expect(await verifyFirebaseIdToken(await token({}, { alg: 'none' }), PROJECT, keys, NOW)).toBeNull()
    const [header, , signature] = (await token()).split('.')
    const forged = `${header}.${part({ iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: 'someone-else', iat: nowS, auth_time: nowS, exp: nowS + 3600 })}.${signature}`
    expect(await verifyFirebaseIdToken(forged, PROJECT, keys, NOW)).toBeNull()
    expect(await verifyFirebaseIdToken('not.a.token', PROJECT, keys, NOW)).toBeNull()
    expect(await verifyFirebaseIdToken('x'.repeat(5000), PROJECT, keys, NOW)).toBeNull()
  })
})

describe('signing a Mac in', () => {
  it('is off until the Firebase web config is set, and when switched off', () => {
    expect(signInOpen(fakeEnv().env)).toBe(true)
    expect(signInOpen(fakeEnv({ FIREBASE_PROJECT_ID: undefined }).env)).toBe(false)
    expect(signInOpen(fakeEnv({ SIGN_IN: 'off' }).env)).toBe(false)
    expect(signInPage(new URL(`https://wiser.test/signin?device=${DEVICE}`), fakeEnv({ SIGN_IN: 'off' }).env).status).toBe(503)
    expect(signInPage(new URL('https://wiser.test/signin?device=nope'), fakeEnv().env).status).toBe(400)
  })

  it("puts the project's config on the page so nothing in it can break out of the script", async () => {
    const page = await signInPage(new URL(`https://wiser.test/signin?device=${DEVICE}`), fakeEnv({ FIREBASE_API_KEY: '</script><b>' }).env).text()
    expect(page).toContain('"authDomain":"wiser-test.firebaseapp.com"')
    expect(page).not.toContain('</script><b>')
  })

  it('links the device only once the token checks out, and signs it out again', async () => {
    const { env, accounts } = fakeEnv()
    const refused = await linkAccount(post('/v1/account/link', { device: DEVICE, idToken: await token({ aud: 'someone-else' }) }), env, keys)
    expect(refused.status).toBe(401)
    expect(accounts.size).toBe(0)

    const linked = await linkAccount(post('/v1/account/link', { device: DEVICE, idToken: await token({ exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000) - 5, auth_time: Math.floor(Date.now() / 1000) - 5 }) }), env, keys)
    expect(linked.status).toBe(200)
    expect(await linked.json()).toEqual({ email: 'someone@example.com', name: 'Someone' })
    expect(await accountOf(env, DEVICE)).toEqual({ email: 'someone@example.com', name: 'Someone' })

    expect((await unlinkAccount(post('/v1/account/unlink', { device: DEVICE }), env)).status).toBe(204)
    expect(await accountOf(env, DEVICE)).toBeNull()
  })

  it('refuses a link with no device or token, and any link while signing in is off', async () => {
    const { env } = fakeEnv()
    expect((await linkAccount(post('/v1/account/link', { device: 'nope', idToken: await token() }), env, keys)).status).toBe(400)
    expect((await linkAccount(post('/v1/account/link', { device: DEVICE }), env, keys)).status).toBe(400)
    expect((await linkAccount(post('/v1/account/link', { device: DEVICE, idToken: await token() }), fakeEnv({ SIGN_IN: 'off' }).env, keys)).status).toBe(503)
  })
})
