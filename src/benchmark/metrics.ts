/**
 * Benchmark Metrics & Scoring Engine
 *
 * Implements:
 * - Word Error Rate (WER) via Levenshtein Dynamic Programming with alignment traceback
 * - Character Error Rate (CER)
 * - Standard Whisper transcript normalization (normalizeTranscript)
 * - False Positive Trigger Rate (FPTR) on pure acoustic noise
 * - False Negative Rate (FNR) & speech onset/ending clipping analysis
 * - Linear interpolation latency percentiles (p50, p90, p95, p99, max, mean)
 * - Anti-hallucination detection (Gzip compression ratio, n-gram loops, blacklists)
 *
 * Conforms to Wisey Dictation Sprint Architecture & Interface Contracts.
 */

import { gzipSync } from 'node:zlib'

// ============================================================================
// Interfaces & Type Definitions (Matching SCOPE.md and PROJECT.md)
// ============================================================================

export interface AlignmentStep {
  type: 'hit' | 'sub' | 'del' | 'ins'
  ref: string | null
  hyp: string | null
}

export interface WerDetails {
  wer: number
  substitutions: number
  deletions: number
  insertions: number
  hits: number
  referenceWordCount: number
  hypothesisWordCount: number
  alignments: AlignmentStep[]
}

export interface CerDetails {
  cer: number
  substitutions: number
  deletions: number
  insertions: number
  hits: number
  referenceCharCount: number
  hypothesisCharCount: number
}

export interface LatencyPercentiles {
  p50: number
  p90: number
  p95: number
  p99: number
  max: number
  mean: number
}

export interface ClippingMetrics {
  onsetClippingMs: number
  endingClippingMs: number
  isOnsetPreserved: boolean
  isEndingPreserved: boolean
}

export interface HallucinationResult {
  isHallucinated: boolean
  reason?: 'compression_ratio_loop' | 'ngram_repetition' | 'blacklist_artifact' | 'foreign_language_runaway'
  compressionRatio: number
}

export interface BenchmarkScenario {
  id: string
  name: string
  speechBuffer: Float32Array
  groundTruth: string
  noiseProfile: 'none' | 'crowd_babble' | 'office_chatter' | 'hvac_hum' | 'keyboard_clicks' | 'distortion'
  snrDb: number | null
  speechTiming?: {
    startMs: number
    endMs: number
  }
  tags?: string[]
}

export interface BenchmarkMetrics {
  wer: number
  cer: number
  falsePositiveTrigger: boolean
  onsetClippingMs: number
  endingClippingMs: number
  latencyMs: number
  hallucinated: boolean
}

// ============================================================================
// Transcript Normalization
// ============================================================================

const NUMBER_WORDS: Record<string, string> = {
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10'
}

/**
 * Standardizes Whisper ASR transcripts for objective scoring.
 * Lowercases, strips non-speech tags, normalizes quotes/dashes/contractions,
 * maps spoken single-digit numbers to digits, and removes punctuation.
 */
export function normalizeTranscript(text: string): string {
  if (!text || !text.trim()) return ''
  let s = text.toLowerCase()

  // 1. Strip Whisper non-speech tags: [BLANK_AUDIO], [MUSIC], (applause), etc.
  s = s.replace(/\[[^\]]*\]/g, ' ')
  s = s.replace(/\([^\)]*\)/g, ' ')
  s = s.replace(/\*[^\*]*\*/g, ' ')

  // 2. Normalize smart quotes and dashes
  s = s.replace(/[\u2018\u2019]/g, "'")
  s = s.replace(/[\u201C\u201D]/g, '"')
  s = s.replace(/[\u2013\u2014]/g, ' ')

  // 3. Remove contraction apostrophes without word splits: "don't" -> "dont"
  s = s.replace(/(\w)['’](\w)/g, '$1$2')

  // 4. Normalize spoken single-digit numbers: "dash bs one" -> "dash bs 1"
  s = s.replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten)\b/g, (m) => NUMBER_WORDS[m] ?? m)

  // 5. Remove punctuation symbols (preserving alphanumeric and whitespace)
  s = s.replace(/[.,\/#!$%\^&\*;:{}=\-_`~()?"'<>@\[\]\\|]/g, ' ')

  // 6. Collapse consecutive whitespace and trim
  return s.replace(/\s+/g, ' ').trim()
}

// ============================================================================
// Word Error Rate (WER) & Details (Levenshtein DP + Alignment Traceback)
// ============================================================================

export function calculateWER(reference: string, hypothesis: string): number {
  return calculateWERDetails(reference, hypothesis).wer
}

export function calculateWERDetails(reference: string, hypothesis: string): WerDetails {
  const normRef = normalizeTranscript(reference)
  const normHyp = normalizeTranscript(hypothesis)

  const refWords = normRef.length > 0 ? normRef.split(' ') : []
  const hypWords = normHyp.length > 0 ? normHyp.split(' ') : []

  const n = refWords.length
  const m = hypWords.length

  if (n === 0) {
    const isHypEmpty = m === 0
    return {
      wer: isHypEmpty ? 0.0 : 1.0,
      substitutions: 0,
      deletions: 0,
      insertions: m,
      hits: 0,
      referenceWordCount: 0,
      hypothesisWordCount: m,
      alignments: hypWords.map((w) => ({ type: 'ins' as const, ref: null, hyp: w }))
    }
  }

  // Dynamic Programming Matrix for Levenshtein Distance
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))

  for (let i = 0; i <= n; i++) dp[i]![0] = i
  for (let j = 0; j <= m; j++) dp[0]![j] = j

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const matchCost = refWords[i - 1] === hypWords[j - 1] ? 0 : 1
      dp[i]![j] = Math.min(
        dp[i - 1]![j]! + 1,           // Deletion
        dp[i]![j - 1]! + 1,           // Insertion
        dp[i - 1]![j - 1]! + matchCost // Substitution or Match
      )
    }
  }

  // Backtracking Alignment
  let i = n
  let j = m
  const alignments: AlignmentStep[] = []
  let substitutions = 0
  let deletions = 0
  let insertions = 0
  let hits = 0

  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && refWords[i - 1] === hypWords[j - 1] && dp[i]![j] === dp[i - 1]![j - 1]) {
      alignments.push({ type: 'hit', ref: refWords[i - 1]!, hyp: hypWords[j - 1]! })
      hits++
      i--
      j--
    } else if (i > 0 && j > 0 && dp[i]![j] === dp[i - 1]![j - 1]! + 1) {
      alignments.push({ type: 'sub', ref: refWords[i - 1]!, hyp: hypWords[j - 1]! })
      substitutions++
      i--
      j--
    } else if (i > 0 && dp[i]![j] === dp[i - 1]![j]! + 1) {
      alignments.push({ type: 'del', ref: refWords[i - 1]!, hyp: null })
      deletions++
      i--
    } else {
      alignments.push({ type: 'ins', ref: null, hyp: hypWords[j - 1]! })
      insertions++
      j--
    }
  }

  alignments.reverse()
  const wer = (substitutions + deletions + insertions) / n

  return {
    wer: Number(wer.toFixed(4)),
    substitutions,
    deletions,
    insertions,
    hits,
    referenceWordCount: n,
    hypothesisWordCount: m,
    alignments
  }
}

// ============================================================================
// Character Error Rate (CER) & Details
// ============================================================================

export function calculateCER(reference: string, hypothesis: string): number {
  return calculateCERDetails(reference, hypothesis).cer
}

export function calculateCERDetails(reference: string, hypothesis: string): CerDetails {
  const r = normalizeTranscript(reference)
  const h = normalizeTranscript(hypothesis)

  const n = r.length
  const m = h.length

  if (n === 0) {
    return {
      cer: m === 0 ? 0.0 : 1.0,
      substitutions: 0,
      deletions: 0,
      insertions: m,
      hits: 0,
      referenceCharCount: 0,
      hypothesisCharCount: m
    }
  }

  // Memory-efficient two-row Int32Array Levenshtein distance
  let prev = new Int32Array(m + 1)
  let curr = new Int32Array(m + 1)

  for (let j = 0; j <= m; j++) prev[j] = j

  for (let i = 1; i <= n; i++) {
    curr[0] = i
    const rChar = r.charCodeAt(i - 1)
    for (let j = 1; j <= m; j++) {
      const cost = rChar === h.charCodeAt(j - 1) ? 0 : 1
      curr[j] = Math.min(
        prev[j]! + 1,
        curr[j - 1]! + 1,
        prev[j - 1]! + cost
      )
    }
    const temp = prev
    prev = curr
    curr = temp
  }

  const editDistance = prev[m]!
  const cer = editDistance / n

  return {
    cer: Number(cer.toFixed(4)),
    substitutions: 0,
    deletions: 0,
    insertions: 0,
    hits: Math.max(0, n - editDistance),
    referenceCharCount: n,
    hypothesisCharCount: m
  }
}

// ============================================================================
// Latency Percentile Distribution (Linear Quantile Interpolation)
// ============================================================================

export function computeLatencyPercentiles(latenciesMs: number[]): LatencyPercentiles {
  if (!latenciesMs || latenciesMs.length === 0) {
    return { p50: 0, p90: 0, p95: 0, p99: 0, max: 0, mean: 0 }
  }

  const sorted = [...latenciesMs].sort((a, b) => a - b)
  const n = sorted.length

  const getPercentile = (p: number): number => {
    if (n === 1) return sorted[0]!
    const idx = (p / 100) * (n - 1)
    const lower = Math.floor(idx)
    const upper = Math.ceil(idx)
    const fraction = idx - lower
    return sorted[lower]! + fraction * (sorted[upper]! - sorted[lower]!)
  }

  const sum = sorted.reduce((acc, v) => acc + v, 0)
  const mean = sum / n

  return {
    p50: Number(getPercentile(50).toFixed(1)),
    p90: Number(getPercentile(90).toFixed(1)),
    p95: Number(getPercentile(95).toFixed(1)),
    p99: Number(getPercentile(99).toFixed(1)),
    max: Number(sorted[n - 1]!.toFixed(1)),
    mean: Number(mean.toFixed(1))
  }
}

// ============================================================================
// False Positive & False Negative Trigger Rates
// ============================================================================

export function evaluateFptr(
  noiseBuffer: Float32Array,
  vadFunction: (buf: Float32Array) => boolean
): boolean {
  return vadFunction(noiseBuffer)
}

export function calculateFPTR(
  noiseScenarios: Float32Array[],
  vadFunction: (buf: Float32Array) => boolean
): number {
  if (!noiseScenarios || noiseScenarios.length === 0) return 0.0
  let falseTriggers = 0
  for (const buf of noiseScenarios) {
    if (vadFunction(buf)) {
      falseTriggers++
    }
  }
  return Number(((falseTriggers / noiseScenarios.length) * 100).toFixed(2))
}

export function calculateFNR(
  speechScenarios: Array<{ hasSpeech: boolean; detectedSpeech: boolean }>
): number {
  const speechOnly = speechScenarios.filter((s) => s.hasSpeech)
  if (speechOnly.length === 0) return 0.0
  const missed = speechOnly.filter((s) => !s.detectedSpeech).length
  return Number(((missed / speechOnly.length) * 100).toFixed(2))
}

export function calculateClipping(
  groundTruthTiming: { startMs: number; endMs: number },
  detectedTiming: { startMs: number; endMs: number }
): ClippingMetrics {
  const onsetClippingMs = Math.max(0, detectedTiming.startMs - groundTruthTiming.startMs)
  const endingClippingMs = Math.max(0, groundTruthTiming.endMs - detectedTiming.endMs)

  return {
    onsetClippingMs: Number(onsetClippingMs.toFixed(1)),
    endingClippingMs: Number(endingClippingMs.toFixed(1)),
    isOnsetPreserved: onsetClippingMs <= 0,
    isEndingPreserved: endingClippingMs <= 0
  }
}

// ============================================================================
// Anti-Hallucination Diagnosis Engine
// ============================================================================

export function detectHallucination(text: string): HallucinationResult {
  if (!text || !text.trim()) {
    return { isHallucinated: false, compressionRatio: 0 }
  }

  const trimmed = text.trim()

  // 1. Check Gzip Compression Ratio Guard (Cr > 2.4 and text length > 30)
  const uncompressed = Buffer.from(trimmed, 'utf-8').length
  const compressed = gzipSync(Buffer.from(trimmed, 'utf-8')).length
  const compressionRatio = Number((uncompressed / Math.max(1, compressed)).toFixed(2))

  if (trimmed.length > 30 && compressionRatio > 2.4) {
    return { isHallucinated: true, reason: 'compression_ratio_loop', compressionRatio }
  }

  // 2. Check n-gram loop repetitions (e.g. "URL URL URL URL" or "and you and you and you")
  if (/\b(\w+)(?:\s+\1){3,}\b/i.test(trimmed)) {
    return { isHallucinated: true, reason: 'ngram_repetition', compressionRatio }
  }
  if (/\b(\w+\s+\w+)(?:\s+\1){2,}\b/i.test(trimmed)) {
    return { isHallucinated: true, reason: 'ngram_repetition', compressionRatio }
  }

  // 3. Check known Whisper non-speech hallucinations
  const blacklist = [
    /\[blank[_\s]audio\]/i,
    /thank\s+you\s+for\s+watching/i,
    /subtitles\s+by/i,
    /please\s+subscribe/i
  ]
  for (const pattern of blacklist) {
    if (pattern.test(trimmed)) {
      return { isHallucinated: true, reason: 'blacklist_artifact', compressionRatio }
    }
  }

  // 4. Welsh runaway filter (yn y, a'r loops)
  if (/\b(?:yn\s+y|a'r|i'r|ac\s+yn)\b/i.test(trimmed) && trimmed.split(/\s+/).length > 4) {
    return { isHallucinated: true, reason: 'foreign_language_runaway', compressionRatio }
  }

  return { isHallucinated: false, compressionRatio }
}
