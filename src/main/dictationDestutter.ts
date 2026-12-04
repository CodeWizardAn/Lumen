import zlib from 'node:zlib'

export interface DestutterResult {
  cleanText: string
  strippedLoop: boolean
}

/**
 * Calculates gzip compression ratio: uncompressed byte length / compressed byte length.
 * Non-repetitive natural prose typically has Cr in [0.8, 1.8].
 * Repetitive runaway transcripts typically have Cr > 2.4.
 */
export function getCompressionRatio(text: string): number {
  if (!text || text.length === 0) return 0
  const inputBuffer = Buffer.from(text, 'utf-8')
  if (inputBuffer.length === 0) return 0
  const compressed = zlib.gzipSync(inputBuffer)
  return inputBuffer.length / compressed.length
}

const NON_SPEECH_BRACKETS =
  /\[(?:music|applause|laughter|cheering|coughing|cough|clears throat|snort|sigh|groan|inaudible|whispering|silence|pant|panting)[^\]]*\]/gi
const NON_SPEECH_PARENS =
  /\((?:music|applause|laughter|cheering|coughing|cough|clears throat|snort|sigh|groan|inaudible|whispering|silence|pant|panting)[^)]*\)/gi
const HESITATION_REGEX = /\b(?:um+|uh+|erm+|hmm+)\b/gi

const PREFIX_EXCLUSIONS = new Set([
  're', 'pre', 'co', 'de', 'sub', 'un', 'non', 'semi', 'anti', 'multi', 'over', 'under', 'mid', 'post'
])

const PROTECTED_HYPHENATED_WORDS = new Set([
  'd-day',
  'c-clamp',
  'b-ball',
  't-top',
  'x-ray',
  'e-mail',
  'u-turn',
  'a-frame',
  't-shirt',
  'v-neck',
  'g-force',
  's-curve',
  'z-score',
  'p-value'
])

const LEGITIMATE_DOUBLES = new Set([
  'that', 'had', 'very', 'really', 'never', 'so', 'too', 'bye', 'night', 'knock', 'fifty', 'bora', 'duran'
])

/**
 * Collapses subword stutters such as "w-w-what" -> "what", "w... what" -> "what", "w what" -> "what", "th-the" -> "the", "th—the" -> "the", "I-I-I" -> "I".
 * Supports ASCII hyphen (-), em-dash (—), en-dash (–), dot/ellipsis, and space-delimited single consonant stutters.
 */
function collapseSubwordStutters(text: string): { result: string; changed: boolean } {
  let changed = false
  let current = text
  const pattern = /\b([a-zA-Z]{1,4})(?:[-—–]|\.{1,3})\s*([a-zA-Z]+)\b/g

  let iterations = 0
  while (iterations < 5) {
    let iterationChanged = false
    current = current.replace(pattern, (match, prefix: string, rest: string) => {
      const pLower = prefix.toLowerCase()
      const rLower = rest.toLowerCase()

      if (PROTECTED_HYPHENATED_WORDS.has(match.toLowerCase())) {
        return match
      }

      if (PREFIX_EXCLUSIONS.has(pLower)) {
        return match
      }

      const isStutter =
        pLower === rLower ||
        (pLower.length === 1 && rLower.startsWith(pLower)) ||
        (!/[aeiouy]/i.test(prefix) && rLower.startsWith(pLower)) ||
        (rLower.startsWith(pLower) && pLower.length <= 3 && !/[aeiouy]/.test(pLower.slice(1)))

      if (isStutter) {
        iterationChanged = true
        changed = true
        if (/^[A-Z]/.test(prefix) && /^[a-z]/.test(rest)) {
          return rest.charAt(0).toUpperCase() + rest.slice(1)
        }
        return rest
      }
      return match
    })

    // Space-separated single consonant stutter: e.g. "w what" -> "what", "b but" -> "but", "c can" -> "can".
    // Never the end of a contraction: the "t" of "didn't the" and the "s" of "let's see" are letters of a word.
    current = current.replace(/(?<![\p{L}\p{N}'’])([b-df-hj-np-tv-zB-DF-HJ-NP-TV-Z])\s+([a-zA-Z]+)\b/gu, (match, prefix: string, rest: string) => {
      if (prefix.toLowerCase() === rest[0]!.toLowerCase() && rest.length > 1) {
        iterationChanged = true
        changed = true
        if (/^[A-Z]/.test(prefix) && /^[a-z]/.test(rest)) {
          return rest.charAt(0).toUpperCase() + rest.slice(1)
        }
        return rest
      }
      return match
    })

    if (!iterationChanged) break
    iterations++
  }

  return { result: current, changed }
}

function collapseCharacterRunaways(text: string): { result: string; changed: boolean } {
  let changed = false
  const result = text.replace(/([^\s])\1{4,}/gu, (_match, char: string) => {
    changed = true
    return char
  })
  return { result, changed }
}

function stripNonSpeechBrackets(text: string): { result: string; changed: boolean } {
  let changed = false
  let result = text.replace(NON_SPEECH_BRACKETS, () => {
    changed = true
    return ''
  })
  result = result.replace(NON_SPEECH_PARENS, () => {
    changed = true
    return ''
  })
  return { result, changed }
}

function cleanHesitationFillers(text: string): { result: string; changed: boolean } {
  let changed = false
  const result = text.replace(HESITATION_REGEX, () => {
    changed = true
    return ''
  })
  return { result, changed }
}

function normalizeWord(word: string): string {
  return word.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
}

/**
 * Strips sliding window n-gram repetitions for k in [1..maxK].
 */
function stripNgramLoops(text: string, maxK: number = 8): { result: string; changed: boolean } {
  const words = text.split(/\s+/).filter(Boolean)
  if (words.length <= 1) return { result: text, changed: false }

  let changed = false
  let currentWords = [...words]

  for (let pass = 0; pass < 3; pass++) {
    let passChanged = false

    for (let k = 1; k <= maxK; k++) {
      if (currentWords.length < k * 2) continue

      const nextWords: string[] = []
      let i = 0

      while (i < currentWords.length) {
        if (i + k * 2 > currentWords.length) {
          while (i < currentWords.length) {
            nextWords.push(currentWords[i]!)
            i++
          }
          break
        }

        const block = currentWords.slice(i, i + k)
        const normBlock = block.map(normalizeWord)

        if (normBlock.some((w) => w.length === 0)) {
          nextWords.push(currentWords[i]!)
          i++
          continue
        }

        let consecutiveMatches = 0
        let lookahead = i + k

        while (lookahead + k <= currentWords.length) {
          const nextBlock = currentWords.slice(lookahead, lookahead + k)
          const normNextBlock = nextBlock.map(normalizeWord)

          let isMatch = true
          for (let b = 0; b < k; b++) {
            if (normBlock[b] !== normNextBlock[b]) {
              isMatch = false
              break
            }
          }

          if (isMatch) {
            consecutiveMatches++
            lookahead += k
          } else {
            break
          }
        }

        const totalBlocks = 1 + consecutiveMatches

        if (k === 1) {
          const word = normBlock[0]!
          const isLegitimateDouble = totalBlocks === 2 && LEGITIMATE_DOUBLES.has(word)
          if (totalBlocks >= 2 && !isLegitimateDouble) {
            nextWords.push(currentWords[i]!)
            i += totalBlocks
            passChanged = true
            changed = true
            continue
          }
        } else if (totalBlocks >= 2) {
          const lastBlockLastWord = currentWords[i + totalBlocks * k - 1]!
          const terminalMatch = lastBlockLastWord.match(/[.!?]+$/)

          for (let b = 0; b < k; b++) {
            let token = currentWords[i + b]!
            if (b === k - 1 && terminalMatch && !/[.!?]$/.test(token)) {
              token = token.replace(/[,;:]+$/, '') + terminalMatch[0]
            }
            nextWords.push(token)
          }
          i += totalBlocks * k
          passChanged = true
          changed = true
          continue
        }

        nextWords.push(currentWords[i]!)
        i++
      }

      currentWords = nextWords
    }

    if (!passChanged) break
  }

  return { result: currentWords.join(' '), changed }
}

export function destutterText(rawText: string): DestutterResult {
  if (!rawText || !rawText.trim()) {
    return { cleanText: '', strippedLoop: false }
  }

  let text = rawText
  let strippedLoop = false

  const initialCr = getCompressionRatio(rawText)
  if (initialCr > 2.4 && rawText.length > 20) {
    strippedLoop = true
  }

  // 1. Non-speech bracket stripping
  const brackets = stripNonSpeechBrackets(text)
  if (brackets.changed) {
    text = brackets.result
    strippedLoop = true
  }

  // 2. Hesitation disfluency stripping
  const hesitation = cleanHesitationFillers(text)
  if (hesitation.changed) {
    text = hesitation.result
    strippedLoop = true
  }

  // 3. Single character runaway collapse
  const chars = collapseCharacterRunaways(text)
  if (chars.changed) {
    text = chars.result
    strippedLoop = true
  }

  // 4. Subword stutter collapse (Tier 1)
  const subword = collapseSubwordStutters(text)
  if (subword.changed) {
    text = subword.result
    strippedLoop = true
  }

  // 5. Sliding-window n-gram cycle stripping for k in [1..8] (Tiers 2 & 3)
  const ngram = stripNgramLoops(text, 8)
  if (ngram.changed) {
    text = ngram.result
    strippedLoop = true
  }

  // Whitespace and punctuation cleanup (preserving intentional line breaks)
  text = text
    .replace(/[^\S\r\n]+/g, ' ')
    .replace(/[^\S\r\n]+([,.:;!?])/g, '$1')
    .trim()

  // 6. Gzip Compression Ratio checking (Cr > 2.4) (Tier 4)
  const cr = getCompressionRatio(text)
  if (cr > 2.4 && text.length > 20) {
    strippedLoop = true

    // Check higher-order cycles up to k = 32 across all token offsets
    const extended = stripNgramLoops(text, 32)
    if (extended.changed) {
      text = extended.result
    }

    // If still Cr > 2.4, deduplicate sentences in first-seen order
    if (getCompressionRatio(text) > 2.4) {
      const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean)
      if (sentences.length > 1) {
        const seen = new Set<string>()
        const unique: string[] = []
        for (const s of sentences) {
          const norm = s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
          if (!seen.has(norm)) {
            seen.add(norm)
            unique.push(s)
          }
        }
        text = unique.join(' ').replace(/[,;:\s–—]+$/, '')
      }
    }

    // If still Cr > 2.4 (e.g. unpunctuated repetitive clauses), deduplicate by clause boundaries
    if (getCompressionRatio(text) > 2.4) {
      const clauses = text.split(/(?<=[,;:–—\n])\s+/).filter(Boolean)
      if (clauses.length > 1) {
        const seen = new Set<string>()
        const unique: string[] = []
        for (const c of clauses) {
          const norm = c.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
          if (!seen.has(norm)) {
            seen.add(norm)
            unique.push(c)
          }
        }
        text = unique.join(' ').replace(/[,;:\s–—]+$/, '')
      }
    }
  }

  // Collapse repeated punctuation runaways
  text = text.replace(/([.!?]){3,}/g, '$1')
  text = text.replace(/([,;:–—-])\1+/g, '$1')

  return {
    cleanText: text.trim(),
    strippedLoop
  }
}

/**
 * Removes repetition and autoregressive loops from a transcript.
 */
export function destutterTranscript(rawText: string): DestutterResult {
  return destutterText(rawText)
}

/**
 * Collapses repetitive tokens, subword stutters, and n-gram runaway cycles.
 */
export function collapseRepetitions(rawText: string): DestutterResult {
  return destutterText(rawText)
}

