import { describe, expect, it } from 'vitest'
import { containsRedaction, maskSecrets } from './secretScan'

// Built from pieces, so no token-shaped string sits in the source for a secret scanner to trip over.
const letters = (count: number): string => 'aB3dE'.repeat(Math.ceil(count / 5)).slice(0, count)
const githubToken = `gh${'p'}_${letters(36)}`
const awsKeyId = `AK${'IA'}${'ABCDEFGHIJKLMNOP'}`
const slackToken = `xo${'xb'}-${'1234567890'}-${letters(24)}`
const stripeKey = `s${'k'}_live_${letters(24)}`
const googleKey = `AI${'za'}${letters(35)}`
const jwt = `ey${'J'}${letters(20)}.ey${'J'}${letters(20)}.${letters(30)}`

describe('maskSecrets', () => {
  it('masks well-known key shapes and names what it masked', () => {
    for (const [secret, kind] of [
      [githubToken, 'GitHub token'],
      [awsKeyId, 'AWS key'],
      [slackToken, 'Slack token'],
      [stripeKey, 'Stripe key'],
      [googleKey, 'Google API key'],
      [jwt, 'JWT']
    ] as const) {
      const { text, kinds } = maskSecrets(`const x = "${secret}"`)
      expect(text).toBe(`const x = "[REDACTED: ${kind}]"`)
      expect(kinds).toEqual([kind])
    }
  })

  it('masks a private key but keeps its line count, so line numbers still match the file', () => {
    const begin = `-----BEGIN ${'RSA '}PRIVATE KEY-----`
    const end = `-----END ${'RSA '}PRIVATE KEY-----`
    const source = `a\n${begin}\nMIIEvQIBADANBg\nkqhkiG9w0BAQEFAASC\n${end}\nb`
    const { text, kinds } = maskSecrets(source)
    expect(text.split('\n')).toHaveLength(source.split('\n').length)
    expect(text).not.toContain('MIIEvQ')
    expect(text.startsWith('a\n[REDACTED: private key]')).toBe(true)
    expect(text.endsWith('\nb')).toBe(true)
    expect(kinds).toEqual(['private key'])
  })

  it('masks a private key that is cut off before its end line', () => {
    const { text } = maskSecrets(`x\n-----BEGIN ${'OPENSSH '}PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA`)
    expect(text).not.toContain('b3BlbnNz')
  })

  it('masks the value of a secret-named assignment but keeps its name', () => {
    expect(maskSecrets(`API_KEY = "${letters(32)}"`).text).toBe('API_KEY = "[REDACTED: secret value]"')
    expect(maskSecrets(`export AWS_SECRET_ACCESS_KEY=${letters(40)}`).text).toBe('export AWS_SECRET_ACCESS_KEY=[REDACTED: secret value]')
    expect(maskSecrets(`{"password": "${letters(20)}"}`).text).toBe('{"password": "[REDACTED: secret value]"}')
  })

  it('masks a password in a URL and a bearer token, keeping the rest', () => {
    expect(maskSecrets('postgres://admin:hunter22xx@db.example.com:5432/shop').text).toBe('postgres://admin:[REDACTED: password]@db.example.com:5432/shop')
    expect(maskSecrets(`Authorization: Bearer ${letters(40)}`).text).toBe('Authorization: Bearer [REDACTED: token]')
  })

  it('leaves ordinary code alone', () => {
    for (const code of [
      'const token = getTokenFromEnv()',
      'password = input("Password: ")',
      'token = process.env.API_TOKEN',
      'secret_name = "database"',
      'pwd = /usr/local/lib/python3.12',
      'author = "jane.doe@example.com"',
      'const hash = sha256(password)',
      'api_key = os.environ["API_KEY"]',
      'max_tokens = 4096',
      'https://example.com/docs/getting-started'
    ]) {
      expect(maskSecrets(code)).toEqual({ text: code, kinds: [] })
    }
  })

  it('says nothing when nothing was masked, and each kind once when several were', () => {
    expect(maskSecrets('hello').kinds).toEqual([])
    expect(maskSecrets(`a ${githubToken} b ${githubToken}`).kinds).toEqual(['GitHub token'])
  })
})

describe('containsRedaction', () => {
  it('spots the mark that stands in for a secret, so it is never written back', () => {
    expect(containsRedaction(`key = "${maskSecrets(`API_KEY = "${letters(32)}"`).text}"`)).toBe(true)
    expect(containsRedaction('key = "[REDACTED: GitHub token]"')).toBe(true)
    expect(containsRedaction('key = "redacted"')).toBe(false)
  })
})
