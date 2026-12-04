/**
 * Secret-looking text, masked before it leaves the Mac. Wiser sends the open file, terminal output and a window's
 * text to the model; a key or token that happens to be in them has no business there. Only well-known key shapes
 * and secret-named assignments with a random-looking value are caught: ordinary code is left alone, since a model
 * that sees "[REDACTED]" where code should be can't read or fix it. Line counts are kept, so line numbers still
 * match the real file.
 */

interface Rule {
  kind: string
  pattern: RegExp
  /** What replaces a match; the groups it keeps (a key's name, a URL's host) are passed in. */
  mask: (match: string, ...groups: string[]) => string
}

/** The text that stands in for a secret. Nothing Wiser writes into a file or types into an app may hold it. */
export const REDACTION_MARK = /\[REDACTED: [a-z0-9 -]+\]/i

export function containsRedaction(text: string): boolean {
  return REDACTION_MARK.test(text)
}

const redacted = (kind: string): string => `[REDACTED: ${kind}]`
const looksRandom = (value: string): boolean => /[A-Za-z]/.test(value) && /\d/.test(value) && !/^[/.]/.test(value)

const RULES: Rule[] = [
  {
    kind: 'private key',
    // To the end marker, or to the end of the text when it is cut off. The lines stay, so line numbers do.
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g,
    mask: (match) => redacted('private key') + '\n'.repeat(match.split('\n').length - 1)
  },
  { kind: 'AWS key', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, mask: () => redacted('AWS key') },
  { kind: 'GitHub token', pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{50,})\b/g, mask: () => redacted('GitHub token') },
  { kind: 'Slack token', pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, mask: () => redacted('Slack token') },
  { kind: 'Stripe key', pattern: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g, mask: () => redacted('Stripe key') },
  { kind: 'Google API key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g, mask: () => redacted('Google API key') },
  { kind: 'API key', pattern: /\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}|hf_[A-Za-z0-9]{30,}|npm_[A-Za-z0-9]{36}|SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43})\b/g, mask: () => redacted('API key') },
  { kind: 'JWT', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, mask: () => redacted('JWT') },
  { kind: 'bearer token', pattern: /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{24,}/g, mask: (_match, prefix = '') => prefix + redacted('token') },
  { kind: 'password in URL', pattern: /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]{3,}(@)/gi, mask: (_match, start = '', at = '') => start + redacted('password') + at },
  {
    // password = "x7Kq9...", API_KEY: abc123..., aws_secret_access_key=...: the name says secret and the value looks random.
    kind: 'secret value',
    pattern: /\b([\w.-]*(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|credential)[\w.-]*["']?\s*[:=]\s*["']?)([A-Za-z0-9+/=_-]{16,})(?=["'\s,;)]|$)/gi,
    mask: (match, start = '', value = '') => (looksRandom(value) ? start + redacted('secret value') : match)
  }
]

export interface MaskedText {
  text: string
  /** What was masked, by kind (never the values), once each. */
  kinds: string[]
}

export function maskSecrets(text: string): MaskedText {
  const kinds = new Set<string>()
  let masked = text
  for (const rule of RULES) {
    masked = masked.replace(rule.pattern, (...args: unknown[]) => {
      const groups = args.slice(0, -2) as string[]
      const result = rule.mask(...(groups as [string, ...string[]]))
      if (result !== groups[0]) kinds.add(rule.kind)
      return result
    })
  }
  return { text: masked, kinds: [...kinds] }
}
