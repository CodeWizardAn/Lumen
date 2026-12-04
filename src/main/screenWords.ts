import type { TargetAnchor } from './targetAnchor'

const UI_STOP_WORDS = new Set([
  'file', 'edit', 'view', 'window', 'help', 'open', 'save', 'cancel', 'close',
  'search', 'terminal', 'settings', 'about', 'quit', 'minimize', 'maximize',
  'undo', 'redo', 'copy', 'paste', 'cut', 'select', 'find', 'replace', 'zoom',
  'preferences', 'format', 'insert', 'tools', 'table', 'share', 'history',
  'bookmarks', 'develop', 'preview', 'print', 'export', 'import', 'delete',
  'remove', 'apply', 'ok', 'yes', 'no', 'true', 'false', 'null', 'undefined',
  'this', 'that', 'with', 'from', 'have', 'were', 'what', 'when', 'where',
  'code', 'selection', 'layout', 'navigate', 'run', 'debug', 'source', 'control',
  'untitled', 'document', 'screen', 'desktop', 'google', 'chrome', 'safari', 'firefox'
])

export interface ScreenWordsOptions {
  maxWords?: number
  minLength?: number
  maxLength?: number
}

/**
 * Extracts salient technical tokens (camelCase, PascalCase, technical acronyms, and dotted identifiers)
 * from visible screen or window text, filtering UI noise.
 */
export function extractScreenWords(text: string, options: ScreenWordsOptions = {}): string[] {
  const maxWords = options.maxWords ?? 24
  const minLength = options.minLength ?? 2
  const maxLength = options.maxLength ?? 32

  if (!text || !text.trim()) return []

  const words = new Map<string, number>()

  const addTerm = (raw: string) => {
    const term = raw.trim().replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, '')
    if (term.length < minLength || term.length > maxLength) return
    if (UI_STOP_WORDS.has(term.toLowerCase())) return
    // Ignore pure numbers
    if (/^\d+$/.test(term)) return
    words.set(term, (words.get(term) ?? 0) + 1)
  }

  // 0. Names of two or three capitalised words on one line ("Claude Code", "Google Meet", "Pull Request"): heard as one
  // term, or the speech service gets "Claude" and "Code" apart and writes "Cloud Code" (measured on 23 Nov 2026).
  const nameMatches = text.match(/\b[A-Z][a-zA-Z0-9]+(?: [A-Z][a-zA-Z0-9]+){1,2}\b/g) ?? []
  for (const m of nameMatches) {
    const parts = m.split(' ')
    // A menu bar ("File Edit View") or a list of the same word is not a name; keep mixed names like "Claude Code" or "Google Meet".
    if (parts.every((part) => UI_STOP_WORDS.has(part.toLowerCase())) || new Set(parts).size < parts.length) continue
    addTerm(m)
  }

  // 1. Mixed-case identifiers (camelCase, PascalCase, e.g. PostHog, PrismaClient, handleSubmit, fetchJWT, userId)
  const mixedMatches = text.match(/\b[a-zA-Z0-9_]{3,}\b/g) ?? []
  for (const m of mixedMatches) {
    if (/[a-z]/.test(m) && /[A-Z]/.test(m) && !/^[A-Z][a-z0-9]+$/.test(m)) {
      addTerm(m)
    }
  }

  // 3. All-caps acronyms & constants (e.g. JWT, RPC, SDK, CORS, LLM, API, CLI, VAD)
  const acronymMatches = text.match(/\b[A-Z][A-Z0-9_]{1,7}\b/g) ?? []
  for (const m of acronymMatches) {
    // Only accept if at least 2 chars and doesn't look like common English words like 'IN', 'ON', 'AT', 'TO', 'BY', 'OR', 'IF', 'IS', 'AS'
    if (['IN', 'ON', 'AT', 'TO', 'BY', 'OR', 'IF', 'IS', 'AS', 'AN', 'AM', 'DO', 'GO', 'HE', 'ME', 'MY', 'NO', 'SO', 'UP', 'US', 'WE'].includes(m)) continue
    addTerm(m)
  }

  // 4. Dotted and underscored identifiers (e.g. next.js, schema.prisma, wiser_device_id)
  const codeMatches = text.match(/\b[a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+|_[a-zA-Z0-9_]+)+\b/g) ?? []
  for (const m of codeMatches) addTerm(m)

  // 5. Significant capitalized nouns with mixed digits or symbols
  const entityMatches = text.match(/\b[A-Z][a-zA-Z0-9_-]{3,}\b/g) ?? []
  for (const m of entityMatches) addTerm(m)

  // Sort by frequency (descending), then by technical term specificity (length)
  const ranked = Array.from(words.entries())
    .sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1]
      return b[0].length - a[0].length
    })
    .map(([term]) => term)

  return ranked.slice(0, maxWords)
}

/**
 * Harvests salient words from the active window title, document path, and window text.
 */
export function harvestScreenWords(
  anchor: TargetAnchor | null,
  screenText?: string | null,
  options?: ScreenWordsOptions
): string[] {
  const sources: string[] = []
  if (anchor?.windowTitle) sources.push(anchor.windowTitle)
  if (anchor?.documentPath) sources.push(anchor.documentPath)
  if (screenText) sources.push(screenText)

  const combined = sources.join(' ')
  return extractScreenWords(combined, options)
}
