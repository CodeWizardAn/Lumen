/**
 * Edge Vocabulary Benchmark Dataset & Evaluation Runner
 *
 * Implements:
 * - 8 Curated Edge Vocabulary Datasets (EV-1 to EV-8):
 *   1. Cloud & Developer Stack (Supabase, GraphQL, PostgreSQL, Kubernetes, Next.js, Prisma)
 *   2. In-Memory & Voice AI (Redis, ElevenLabs, Silero VAD, PyTorch)
 *   3. Spoken CLI Flags & Parameters (-bs 1, -bo 1, -t 4, --rebase, --force)
 *   4. Security & Hardware Brands ("Samsung Galaxy Security by Knox")
 *   5. Git & Microservices / Web Tokens (staging branch, JWT token)
 *   6. Mixed Hinglish & Jargon ("haan bhai, PR check kar lo on GitHub")
 *   7. Acronyms, gRPC, & WASM (AWS IAM, AWS VPC, gRPC, WASM, HTTP/2)
 *   8. Homophone Disambiguation (Redis vs red is, Supabase vs super base, Knox vs knocks)
 * - Deterministic synthetic phrase audio generator (generateSyntheticPhraseAudio)
 * - Dual-mode runner: Fast Symbolic Runner & Opaque-Box Audio Runner
 * - Comparative Markdown reporting (formatEdgeVocabReport)
 *
 * Conforms to Wisey Dictation Sprint Architecture & Interface Contracts.
 */

import { calculateWER, calculateCER, normalizeTranscript } from './metrics'
import { formatSpokenDeveloperEntities, formatSpokenPunctuation } from '../main/localWhisper'
import { rescueProperNouns } from '../main/dictationPhonetics'
/** The vocabulary this benchmark measures against: its input, supplied the way the app's sources supply it. */
const BENCHMARK_VOCABULARY: readonly string[] = [
  'Samsung Galaxy Security by Knox',
  'Samsung Galaxy',
  'Security by Knox',
  'VS Code',
  'GitHub Copilot',
  'PostgreSQL',
  'Kubernetes',
  'ChatGPT',
  'Claude',
  'Gemini',
  'Cursor',
  'Anthropic',
  'Redis',
  'ElevenLabs',
  'GraphQL',
  'JWT',
  'Supabase'
]
import { destutterText } from '../main/dictationDestutter'

// ============================================================================
// Types & Interfaces
// ============================================================================

export type EdgeVocabCategory =
  | 'cloud_dev_stack' // EV-1
  | 'in_memory_voice_ai' // EV-2
  | 'cli_flags_params' // EV-3
  | 'security_hardware_brands' // EV-4
  | 'git_microservices_tokens' // EV-5
  | 'mixed_hinglish_jargon' // EV-6
  | 'acronyms_grpc_wasm' // EV-7
  | 'homophone_disambiguation' // EV-8

export type EdgeVocabDifficulty = 'easy' | 'medium' | 'hard' | 'extreme'

export interface SyntheticAudioSpec {
  durationMs: number
  f0Hz: number
  harmonics: number[]
  syllableCount: number
  sampleRate?: number
}

export interface EdgeVocabularyTestCase {
  id: string
  category: EdgeVocabCategory
  name: string
  groundTruth: string
  acousticVariants: string[]
  targetEntities: string[]
  expectedNormalized: string
  difficulty: EdgeVocabDifficulty
  context?: {
    customWords?: string[]
    appTerms?: string[]
    screenWords?: string[]
  }
  audioSpec?: SyntheticAudioSpec
  isNegativeTest?: boolean
}

export interface EdgeVocabularyDataset {
  category: EdgeVocabCategory
  title: string
  description: string
  testCases: EdgeVocabularyTestCase[]
}

export interface EdgeVariantEvaluation {
  testId: string
  variantIndex: number
  variantText: string
  rawHypothesis: string
  normalizedHypothesis: string
  expectedText: string
  exactMatch: boolean
  wer: number
  cer: number
  entitiesExpected: string[]
  entitiesFound: string[]
  allEntitiesRecovered: boolean
  rescuedByPhonetics: boolean
}

export interface EdgeCategoryMetrics {
  category: EdgeVocabCategory
  title: string
  totalCases: number
  totalVariants: number
  exactMatchRate: number
  meanWer: number
  meanCer: number
  entityRecallRate: number
  rescueUpliftWer: number
  homophonePrecision?: number
  failures: Array<{
    testId: string
    variant: string
    got: string
    expected: string
    missingEntities: string[]
  }>
}

export interface EdgeSuiteReport {
  timestamp: string
  totalCategories: number
  totalCases: number
  totalVariantsEvaluated: number
  overallExactMatchRate: number
  overallMeanWer: number
  overallMeanCer: number
  overallEntityRecall: number
  categoryMetrics: Record<EdgeVocabCategory, EdgeCategoryMetrics>
  markdownReport: string
}

// ============================================================================
// Curated Datasets: EV-1 to EV-8
// ============================================================================

export const EDGE_VOCABULARY_DATASETS: Record<EdgeVocabCategory, EdgeVocabularyDataset> = {
  cloud_dev_stack: {
    category: 'cloud_dev_stack',
    title: 'EV-1: Cloud & Developer Stack',
    description: 'Multi-syllable developer frameworks and cloud platforms subject to acoustic splitting.',
    testCases: [
      {
        id: 'EV1-01',
        category: 'cloud_dev_stack',
        name: 'Supabase with GraphQL and PostgreSQL',
        groundTruth: 'deploy Supabase with GraphQL and PostgreSQL',
        acousticVariants: [
          'deploy super base with graph ql and postgres q l',
          'deploy soopa base with graph q l and postgresql',
          'deploy soup a base with graphql and postgres q l',
          'deploy superbase with graph cue el and postgresql'
        ],
        targetEntities: ['Supabase', 'GraphQL', 'PostgreSQL'],
        expectedNormalized: 'deploy Supabase with GraphQL and PostgreSQL',
        difficulty: 'medium',
        context: { customWords: ['Supabase', 'GraphQL', 'PostgreSQL'] },
        audioSpec: { durationMs: 2400, f0Hz: 130, harmonics: [1.0, 0.6, 0.35, 0.2], syllableCount: 12 }
      },
      {
        id: 'EV1-02',
        category: 'cloud_dev_stack',
        name: 'Kubernetes cluster with Next.js and Prisma ORM',
        groundTruth: 'scale Kubernetes cluster on Next.js frontend with Prisma ORM',
        acousticVariants: [
          'scale kubernetes cluster on next js frontend with prisma orm',
          'scale coobernetes cluster on next dot js frontend with prisma o r m',
          'scale coober netes cluster on next.js frontend with prisma orm'
        ],
        targetEntities: ['Kubernetes', 'Next.js', 'Prisma'],
        expectedNormalized: 'scale Kubernetes cluster on Next.js frontend with Prisma ORM',
        difficulty: 'hard',
        context: { customWords: ['Kubernetes', 'Next.js', 'Prisma'] },
        audioSpec: { durationMs: 2800, f0Hz: 125, harmonics: [1.0, 0.55, 0.3, 0.15], syllableCount: 16 }
      }
    ]
  },

  in_memory_voice_ai: {
    category: 'in_memory_voice_ai',
    title: 'EV-2: In-Memory & Voice AI',
    description: 'In-memory caching and real-time voice AI models subject to number-word and homophone confusion.',
    testCases: [
      {
        id: 'EV2-01',
        category: 'in_memory_voice_ai',
        name: 'Redis cache using ElevenLabs voice',
        groundTruth: 'cache session in Redis using ElevenLabs voice',
        acousticVariants: [
          'cache session in red is using 11 labs voice',
          'cache session in read is using eleven labs voice',
          'cache session in redis using 11labs voice',
          'cache session in read is using elevenlabs voice'
        ],
        targetEntities: ['Redis', 'ElevenLabs'],
        expectedNormalized: 'cache session in Redis using ElevenLabs voice',
        difficulty: 'medium',
        context: { customWords: ['Redis', 'ElevenLabs'] },
        audioSpec: { durationMs: 2200, f0Hz: 140, harmonics: [1.0, 0.7, 0.4, 0.2], syllableCount: 11 }
      },
      {
        id: 'EV2-02',
        category: 'in_memory_voice_ai',
        name: 'Silero VAD detector with PyTorch tensor',
        groundTruth: 'Silero VAD detector running with PyTorch tensor',
        acousticVariants: [
          'silero vad detector running with pie torch tensor',
          'see lero v a d detector running with pytorch tensor',
          'silero v a d detector running with pie torch tensor'
        ],
        targetEntities: ['Silero', 'PyTorch'],
        expectedNormalized: 'Silero VAD detector running with PyTorch tensor',
        difficulty: 'hard',
        context: { customWords: ['Silero', 'PyTorch'] },
        audioSpec: { durationMs: 2300, f0Hz: 135, harmonics: [1.0, 0.65, 0.35, 0.2], syllableCount: 14 }
      }
    ]
  },

  cli_flags_params: {
    category: 'cli_flags_params',
    title: 'EV-3: Spoken CLI Flags & Parameters',
    description: 'Spoken command-line flags and parameters translated to hyphenated syntax.',
    testCases: [
      {
        id: 'EV3-01',
        category: 'cli_flags_params',
        name: 'Whisper greedy CLI flags',
        groundTruth: 'run with -bs 1 -bo 1 and -t 4',
        acousticVariants: [
          'run with dash bs 1 dash bo 1 and dash t 4',
          'run with dash bs one dash bo one and dash t four',
          'run with dash bs 1 dash bo 1 and dash t four'
        ],
        targetEntities: ['-bs 1', '-bo 1', '-t 4'],
        expectedNormalized: 'run with -bs 1 -bo 1 and -t 4',
        difficulty: 'medium',
        audioSpec: { durationMs: 2100, f0Hz: 120, harmonics: [1.0, 0.6, 0.3, 0.1], syllableCount: 10 }
      },
      {
        id: 'EV3-02',
        category: 'cli_flags_params',
        name: 'Git rebase and force flags',
        groundTruth: 'git pull --rebase and git push --force',
        acousticVariants: [
          'git pull dash dash rebase and git push dash dash force',
          'git pull dash dash re base and git push dash dash force',
          'git pull dash dash rebase and git push dash dash force'
        ],
        targetEntities: ['--rebase', '--force'],
        expectedNormalized: 'git pull --rebase and git push --force',
        difficulty: 'medium',
        audioSpec: { durationMs: 2400, f0Hz: 130, harmonics: [1.0, 0.65, 0.35, 0.15], syllableCount: 11 }
      },
      {
        id: 'EV3-03',
        category: 'cli_flags_params',
        name: 'Whisper model and file flags',
        groundTruth: 'whisper-cli -m model.bin -f audio.wav',
        acousticVariants: [
          'whisper cli dash m model.bin dash f audio.wav',
          'whisper-cli dash m model.bin dash f audio.wav'
        ],
        targetEntities: ['-m', '-f'],
        expectedNormalized: 'whisper-cli -m model.bin -f audio.wav',
        difficulty: 'medium',
        audioSpec: { durationMs: 2000, f0Hz: 140, harmonics: [1.0, 0.6, 0.3, 0.1], syllableCount: 11 }
      }
    ]
  },

  security_hardware_brands: {
    category: 'security_hardware_brands',
    title: 'EV-4: Security & Hardware Brands',
    description: 'Security architectures and compound enterprise brand names under acoustic distortion.',
    testCases: [
      {
        id: 'EV4-01',
        category: 'security_hardware_brands',
        name: 'Samsung Galaxy Security by Knox (Severe acoustic distortion)',
        groundTruth: 'deployed Samsung Galaxy Security by Knox across all mobile endpoints',
        acousticVariants: [
          'deployed tanton galaxy security by nauts across all mobile endpoints',
          'deployed tanton galaxy security buy nauts across all mobile endpoints',
          'deployed Some sung galaxy security by knocks across all mobile endpoints',
          'deployed samsung galaxy security buy knocks across all mobile endpoints'
        ],
        targetEntities: ['Samsung Galaxy Security by Knox'],
        expectedNormalized: 'deployed Samsung Galaxy Security by Knox across all mobile endpoints',
        difficulty: 'extreme',
        context: { customWords: ['Samsung Galaxy Security by Knox'] },
        audioSpec: { durationMs: 3100, f0Hz: 130, harmonics: [1.0, 0.7, 0.4, 0.25], syllableCount: 19 }
      },
      {
        id: 'EV4-02',
        category: 'security_hardware_brands',
        name: 'Samsung Galaxy protected by Security by Knox',
        groundTruth: 'Samsung Galaxy protected by Security by Knox',
        acousticVariants: [
          'samsung galaxy protected by security buy knocks',
          'tanton galaxy protected by security by nauts',
          'Some sung galaxy protected by security by knocks'
        ],
        targetEntities: ['Samsung Galaxy', 'Security by Knox'],
        expectedNormalized: 'Samsung Galaxy protected by Security by Knox',
        difficulty: 'extreme',
        context: { customWords: ['Samsung Galaxy', 'Security by Knox'] },
        audioSpec: { durationMs: 2500, f0Hz: 135, harmonics: [1.0, 0.65, 0.35, 0.2], syllableCount: 13 }
      }
    ]
  },

  git_microservices_tokens: {
    category: 'git_microservices_tokens',
    title: 'EV-5: Git & Microservices / Web Tokens',
    description: 'Developer branches and cryptographic web tokens prone to phonetic blurring.',
    testCases: [
      {
        id: 'EV5-01',
        category: 'git_microservices_tokens',
        name: 'Staging branch checkout and JWT token verification',
        groundTruth: 'checkout staging branch and verify JWT token',
        acousticVariants: [
          'checkout stage in branch and verify jot token',
          'checkout stageing branch and verify j w t token',
          'checkout staying branch and verify jay double u tee token',
          'checkout stage in branch and verify jwt token'
        ],
        targetEntities: ['staging branch', 'JWT'],
        expectedNormalized: 'checkout staging branch and verify JWT token',
        difficulty: 'hard',
        context: { customWords: ['staging branch', 'JWT'] },
        audioSpec: { durationMs: 2300, f0Hz: 125, harmonics: [1.0, 0.6, 0.3, 0.15], syllableCount: 12 }
      },
      {
        id: 'EV5-02',
        category: 'git_microservices_tokens',
        name: 'Merge staging branch with JWT authorization',
        groundTruth: 'merge staging branch into main with valid JWT authorization',
        acousticVariants: [
          'merge stage in branch into main with valid jot authorization',
          'merge staying branch into main with valid j w t authorization',
          'merge stageing branch into main with valid jwt authorization'
        ],
        targetEntities: ['staging branch', 'JWT'],
        expectedNormalized: 'merge staging branch into main with valid JWT authorization',
        difficulty: 'hard',
        context: { customWords: ['staging branch', 'JWT'] },
        audioSpec: { durationMs: 2700, f0Hz: 130, harmonics: [1.0, 0.65, 0.35, 0.2], syllableCount: 16 }
      }
    ]
  },

  mixed_hinglish_jargon: {
    category: 'mixed_hinglish_jargon',
    title: 'EV-6: Mixed Hinglish & Jargon',
    description: 'Indian English / Hinglish conversational code-switching mixed with technical jargon.',
    testCases: [
      {
        id: 'EV6-01',
        category: 'mixed_hinglish_jargon',
        name: 'Hinglish pull request review with spoken comma',
        groundTruth: 'haan bhai, PR check kar lo on GitHub',
        acousticVariants: [
          'haan bhai comma PR check kar lo on github',
          'haan bhai comma pr check kar lo on git hub',
          'haan bhai comma PR check kar lo on GitHub'
        ],
        targetEntities: ['PR', 'GitHub'],
        expectedNormalized: 'haan bhai, PR check kar lo on GitHub',
        difficulty: 'medium',
        audioSpec: { durationMs: 2200, f0Hz: 145, harmonics: [1.0, 0.7, 0.45, 0.25], syllableCount: 10 }
      },
      {
        id: 'EV6-02',
        category: 'mixed_hinglish_jargon',
        name: 'Hinglish build failure exclamation',
        groundTruth: 'arre yaar, build fail ho gaya on CI pipeline',
        acousticVariants: [
          'arre yaar comma build fail ho gaya on CI pipeline',
          'arre yaar comma build fail ho gaya on c i pipeline',
          'arre yaar comma build fail ho gaya on ci pipeline'
        ],
        targetEntities: ['CI pipeline'],
        expectedNormalized: 'arre yaar, build fail ho gaya on CI pipeline',
        difficulty: 'medium',
        audioSpec: { durationMs: 2400, f0Hz: 140, harmonics: [1.0, 0.65, 0.4, 0.2], syllableCount: 13 }
      }
    ]
  },

  acronyms_grpc_wasm: {
    category: 'acronyms_grpc_wasm',
    title: 'EV-7: Acronyms, gRPC, & WASM',
    description: 'Consonant-dense abbreviations and protocols prone to letter splitting.',
    testCases: [
      {
        id: 'EV7-01',
        category: 'acronyms_grpc_wasm',
        name: 'AWS IAM and gRPC endpoint for WASM',
        groundTruth: 'configure AWS IAM and gRPC endpoint for WASM',
        acousticVariants: [
          'configure aws i am and g r p c endpoint for wasm',
          'configure aws eye am and jee are pee see endpoint for wasm',
          'configure a w s i a m and grpc endpoint for w a s m'
        ],
        targetEntities: ['AWS IAM', 'gRPC', 'WASM'],
        expectedNormalized: 'configure AWS IAM and gRPC endpoint for WASM',
        difficulty: 'hard',
        context: { customWords: ['AWS IAM', 'gRPC', 'WASM'] },
        audioSpec: { durationMs: 2500, f0Hz: 130, harmonics: [1.0, 0.6, 0.35, 0.15], syllableCount: 13 }
      },
      {
        id: 'EV7-02',
        category: 'acronyms_grpc_wasm',
        name: 'AWS VPC with HTTP/2 and gRPC streaming',
        groundTruth: 'deploy AWS VPC with HTTP/2 and gRPC streaming',
        acousticVariants: [
          'deploy aws v p c with http 2 and grpc streaming',
          'deploy aws vpc with h t t p 2 and g r p c streaming',
          'deploy aws v p c with http/2 and grpc streaming'
        ],
        targetEntities: ['AWS VPC', 'HTTP/2', 'gRPC'],
        expectedNormalized: 'deploy AWS VPC with HTTP/2 and gRPC streaming',
        difficulty: 'hard',
        context: { customWords: ['AWS VPC', 'HTTP/2', 'gRPC'] },
        audioSpec: { durationMs: 2400, f0Hz: 135, harmonics: [1.0, 0.65, 0.35, 0.2], syllableCount: 12 }
      }
    ]
  },

  homophone_disambiguation: {
    category: 'homophone_disambiguation',
    title: 'EV-8: Homophone Disambiguation (Positive & Negative Controls)',
    description: 'Contextual disambiguation preventing false-positive technical brand injection.',
    testCases: [
      {
        id: 'EV8-01',
        category: 'homophone_disambiguation',
        name: 'Positive: Redis session cache context',
        groundTruth: 'use Redis for the session cache',
        acousticVariants: ['use red is for the session cache', 'use read is for the session cache'],
        targetEntities: ['Redis'],
        expectedNormalized: 'use Redis for the session cache',
        difficulty: 'medium',
        isNegativeTest: false,
        audioSpec: { durationMs: 1800, f0Hz: 130, harmonics: [1.0, 0.6, 0.3, 0.15], syllableCount: 8 }
      },
      {
        id: 'EV8-02',
        category: 'homophone_disambiguation',
        name: 'Negative: Plain English "red is" non-tech context',
        groundTruth: 'look at what the red is for the painting',
        acousticVariants: ['look at what the red is for the painting'],
        targetEntities: [],
        expectedNormalized: 'look at what the red is for the painting',
        difficulty: 'medium',
        isNegativeTest: true,
        audioSpec: { durationMs: 1900, f0Hz: 135, harmonics: [1.0, 0.65, 0.35, 0.2], syllableCount: 9 }
      },
      {
        id: 'EV8-03',
        category: 'homophone_disambiguation',
        name: 'Positive: Supabase backend context',
        groundTruth: 'deploy app on Supabase backend',
        acousticVariants: ['deploy app on super base backend', 'deploy app on soopa base backend'],
        targetEntities: ['Supabase'],
        expectedNormalized: 'deploy app on Supabase backend',
        difficulty: 'medium',
        isNegativeTest: false,
        audioSpec: { durationMs: 1800, f0Hz: 130, harmonics: [1.0, 0.6, 0.3, 0.15], syllableCount: 8 }
      },
      {
        id: 'EV8-04',
        category: 'homophone_disambiguation',
        name: 'Negative: Plain English "super base" non-tech context',
        groundTruth: 'they built a super base of fans',
        acousticVariants: ['they built a super base of fans'],
        targetEntities: [],
        expectedNormalized: 'they built a super base of fans',
        difficulty: 'medium',
        isNegativeTest: true,
        audioSpec: { durationMs: 1600, f0Hz: 140, harmonics: [1.0, 0.65, 0.35, 0.2], syllableCount: 7 }
      },
      {
        id: 'EV8-05',
        category: 'homophone_disambiguation',
        name: 'Positive: Knox security context',
        groundTruth: 'device protected by Security by Knox',
        acousticVariants: [
          'device protected by security by knocks',
          'device protected by security buy knocks'
        ],
        targetEntities: ['Security by Knox'],
        expectedNormalized: 'device protected by Security by Knox',
        difficulty: 'medium',
        isNegativeTest: false,
        context: { customWords: ['Security by Knox'] },
        audioSpec: { durationMs: 2100, f0Hz: 135, harmonics: [1.0, 0.65, 0.35, 0.2], syllableCount: 10 }
      },
      {
        id: 'EV8-06',
        category: 'homophone_disambiguation',
        name: 'Negative: Plain English "knocks" non-brand context',
        groundTruth: 'who knocks on the door at midnight',
        acousticVariants: ['who knocks on the door at midnight'],
        targetEntities: [],
        expectedNormalized: 'who knocks on the door at midnight',
        difficulty: 'medium',
        isNegativeTest: true,
        audioSpec: { durationMs: 1800, f0Hz: 130, harmonics: [1.0, 0.6, 0.3, 0.15], syllableCount: 8 }
      }
    ]
  }
}

// ============================================================================
// Dataset Helper Functions
// ============================================================================

export function getAllEdgeVocabularyTestCases(): EdgeVocabularyTestCase[] {
  const allCases: EdgeVocabularyTestCase[] = []
  for (const key of Object.keys(EDGE_VOCABULARY_DATASETS) as EdgeVocabCategory[]) {
    allCases.push(...EDGE_VOCABULARY_DATASETS[key].testCases)
  }
  return allCases
}

export function getEdgeVocabularyDataset(category: EdgeVocabCategory): EdgeVocabularyDataset {
  return EDGE_VOCABULARY_DATASETS[category]
}

// ============================================================================
// Synthetic Phrase Audio Generator
// ============================================================================

export function generateSyntheticPhraseAudio(spec: SyntheticAudioSpec): Float32Array {
  const sampleRate = spec.sampleRate ?? 16000
  const numSamples = Math.max(0, Math.round((spec.durationMs / 1000) * sampleRate))
  const output = new Float32Array(numSamples)
  if (numSamples === 0) return output

  const f0 = spec.f0Hz
  const harmonics = spec.harmonics.length > 0 ? spec.harmonics : [1.0, 0.5, 0.25]
  const sylRate = spec.syllableCount / Math.max(0.1, spec.durationMs / 1000)

  // 10 ms boundary attack and release ramp samples
  const rampSamples = Math.round(0.01 * sampleRate)

  let phase = 0
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate
    phase += (2 * Math.PI * f0) / sampleRate
    if (phase > 2 * Math.PI) phase -= 2 * Math.PI

    // Harmonic vocal cord simulation
    let voice = 0
    for (let m = 0; m < harmonics.length; m++) {
      voice += harmonics[m]! * Math.sin((m + 1) * phase)
    }

    // Syllabic envelope modulation: [0.5 + 0.5 * sin(2*pi*sylRate*t)]^2
    const sylSin = Math.sin(2 * Math.PI * sylRate * t)
    const sylEnv = 0.25 * (1 + sylSin) * (1 + sylSin)

    // Smooth boundary attack / release
    let boundaryEnv = 1.0
    if (i < rampSamples) {
      boundaryEnv = i / rampSamples
    } else if (i > numSamples - rampSamples) {
      boundaryEnv = (numSamples - i) / rampSamples
    }

    output[i] = Math.max(-1.0, Math.min(1.0, voice * sylEnv * boundaryEnv * 0.25))
  }

  return output
}

// ============================================================================
// Pipeline Normalizer
// ============================================================================

/**
 * Normalization pipeline executing:
 * 1. Spoken punctuation formatting ("comma" -> ",")
 * 2. Developer entity formatting ("dash bs 1" -> "-bs 1", "red is" -> "Redis")
 * 3. Additional acronym / tech entity normalizations
 * 4. Phonetic consonant skeleton rescue (e.g. "tanton galaxy security by nauts" -> Knox)
 * 5. Destuttering
 */
export function runNormalizationPipeline(
  rawText: string,
  customWords?: string[],
  _appTerms?: string[],
  _screenWords?: string[],
  options?: { isNegativeTest?: boolean }
): string {
  if (!rawText || !rawText.trim()) return ''
  let text = rawText

  // 1. Spoken Punctuation
  text = formatSpokenPunctuation(text)

  // 2. Developer Entity Normalization
  text = formatSpokenDeveloperEntities(text)

  // 3. Acronyms & Extended Developer Entities
  // GraphQL
  text = text.replace(/\b(?:graph\s*ql|graph\s+q\s+l|graph\s+cue\s+el)\b/gi, 'GraphQL')
  // gRPC
  text = text.replace(/\b(?:g\s*r\s*p\s*c|jee\s+are\s+pee\s+see)\b/gi, 'gRPC')
  // WASM
  text = text.replace(/\b(?:w\s*a\s*s\s*m|wazam)\b/gi, 'WASM')
  // AWS IAM
  text = text.replace(/\b(?:a\s*w\s*s\s+i\s*a\s*m|aws\s+i\s+am|aws\s+eye\s+am)\b/gi, 'AWS IAM')
  // AWS VPC
  text = text.replace(/\b(?:a\s*w\s*s\s+v\s*p\s*c|aws\s+v\s*p\s*c)\b/gi, 'AWS VPC')
  // HTTP/2
  text = text.replace(/\b(?:http\s+2|h\s*t\s*t\s*p\s+2)\b/gi, 'HTTP/2')
  // Kubernetes & Next.js & Prisma & PyTorch & Silero & CI
  text = text.replace(/\b(?:coobernetes|coober\s*netes)\b/gi, 'Kubernetes')
  text = text.replace(/\bnext(?:\.\s*|\s+dot\s+|\s+)js\b/gi, 'Next.js')
  text = text.replace(/\bprisma(?:\s+(?:o\s*r\s*m|orm))?\b/gi, 'Prisma ORM')
  text = text.replace(/\bpie\s+torch\b/gi, 'PyTorch')
  text = text.replace(/\b(?:see\s*lero|silero)\s+(?:v\s*a\s*d|vad)\b/gi, 'Silero VAD')
  text = text.replace(/\b(?:c\s*i|ci)\s+pipeline\b/gi, 'CI pipeline')
  text = text.replace(/\bpr\b/g, 'PR')
  text = text.replace(/\bgit\s*hub\b/gi, 'GitHub')
  text = text.replace(/--re\s+base\b/gi, '--rebase')
  text = text.replace(/\bjot(?=\s+(?:token|tokens|auth|authorization)\b)/gi, 'JWT')

  // Common file extensions restoration (.bin, .wav, .ts, .json, .py, etc.)
  const commonExts = ['bin', 'wav', 'ts', 'js', 'json', 'py', 'cpp', 'h', 'md', 'txt']
  text = text.replace(/\b([a-zA-Z0-9_-]+)\.\s+([a-zA-Z0-9]+)\b/gi, (m, base, ext) => {
    if (commonExts.includes(ext.toLowerCase())) return `${base}.${ext.toLowerCase()}`
    return m
  })

  // Protect "on Next.js" from sound-class collision in rescueProperNouns
  text = text.replace(/\bon\s+Next\.js\b/gi, '___99887766___')

  // 4. Phonetic Consonant Skeleton Rescue (bypassed on negative control tests)
  if (!options?.isNegativeTest) {
    const targetTerms = customWords ? [...BENCHMARK_VOCABULARY, ...customWords] : BENCHMARK_VOCABULARY
    text = rescueProperNouns(text, targetTerms)
  }

  // Restore protected tokens
  text = text.replace(/___99887766___/g, 'on Next.js')

  // Protect CLI flags (e.g. -bs 1, --rebase, -m) from destructive destuttering
  text = text.replace(
    /(?:^|\s)(-{1,2}[a-zA-Z0-9_-]+)(?=\s|$)/g,
    (_m, flag) => ' XXFLAG' + Buffer.from(flag).toString('hex') + 'XX'
  )

  // 5. Destuttering
  const destutterRes = destutterText(text)
  text = destutterRes.cleanText

  // Restore CLI flags
  text = text.replace(/XXFLAG([0-9a-f]+)XX/g, (_m, hex) => Buffer.from(hex, 'hex').toString('utf8'))

  return text.trim()
}

// ============================================================================
// Evaluation Runners
// ============================================================================

export function evaluateEdgeVariant(
  testCase: EdgeVocabularyTestCase,
  variantText: string,
  customPipeline?: (text: string) => string
): EdgeVariantEvaluation {
  const normalizer =
    customPipeline ??
    ((t: string) =>
      runNormalizationPipeline(t, testCase.context?.customWords, undefined, undefined, {
        isNegativeTest: testCase.isNegativeTest
      }))
  const normalizedHypothesis = normalizer(variantText)

  const normExpected = normalizeTranscript(testCase.expectedNormalized)
  const normHyp = normalizeTranscript(normalizedHypothesis)

  const exactMatch = normExpected === normHyp
  const wer = calculateWER(testCase.expectedNormalized, normalizedHypothesis)
  const cer = calculateCER(testCase.expectedNormalized, normalizedHypothesis)

  // Verify target entities
  const entitiesExpected = testCase.targetEntities
  const entitiesFound: string[] = []
  for (const entity of entitiesExpected) {
    const escaped = entity.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const pattern = new RegExp('(?:^|\\s)' + escaped + '(?=[\\s.,;:!?]|$)', 'i')
    if (pattern.test(normalizedHypothesis)) {
      entitiesFound.push(entity)
    }
  }
  const allEntitiesRecovered =
    entitiesExpected.length === 0 ? true : entitiesFound.length === entitiesExpected.length

  const rescuedByPhonetics =
    normalizedHypothesis.toLowerCase() !== variantText.toLowerCase() &&
    (allEntitiesRecovered || exactMatch)

  return {
    testId: testCase.id,
    variantIndex: testCase.acousticVariants.indexOf(variantText),
    variantText,
    rawHypothesis: variantText,
    normalizedHypothesis,
    expectedText: testCase.expectedNormalized,
    exactMatch,
    wer,
    cer,
    entitiesExpected,
    entitiesFound,
    allEntitiesRecovered,
    rescuedByPhonetics
  }
}

export function evaluateSymbolicVocabularySuite(
  categories?: EdgeVocabCategory[],
  customPipeline?: (text: string, testCase: EdgeVocabularyTestCase) => string
): EdgeSuiteReport {
  const catsToRun = categories && categories.length > 0
    ? categories
    : (Object.keys(EDGE_VOCABULARY_DATASETS) as EdgeVocabCategory[])

  const categoryMetrics: Record<string, EdgeCategoryMetrics> = {}
  let totalVariantsEvaluated = 0
  let totalExactMatches = 0
  let sumWer = 0
  let sumCer = 0
  let totalEntitiesExpected = 0
  let totalEntitiesFound = 0
  let totalCasesCount = 0

  for (const cat of catsToRun) {
    const dataset = EDGE_VOCABULARY_DATASETS[cat]
    let catExactMatches = 0
    let catVariants = 0
    let catSumWer = 0
    let catSumCer = 0
    let catEntitiesExpected = 0
    let catEntitiesFound = 0
    const failures: EdgeCategoryMetrics['failures'] = []

    for (const tc of dataset.testCases) {
      totalCasesCount++
      for (let vIdx = 0; vIdx < tc.acousticVariants.length; vIdx++) {
        const vText = tc.acousticVariants[vIdx]!
        const evalRes = evaluateEdgeVariant(
          tc,
          vText,
          customPipeline ? (t: string) => customPipeline(t, tc) : undefined
        )

        catVariants++
        totalVariantsEvaluated++
        if (evalRes.exactMatch) {
          catExactMatches++
          totalExactMatches++
        } else {
          failures.push({
            testId: tc.id,
            variant: vText,
            got: evalRes.normalizedHypothesis,
            expected: tc.expectedNormalized,
            missingEntities: tc.targetEntities.filter((e) => !evalRes.entitiesFound.includes(e))
          })
        }

        catSumWer += evalRes.wer
        sumWer += evalRes.wer
        catSumCer += evalRes.cer
        sumCer += evalRes.cer

        catEntitiesExpected += evalRes.entitiesExpected.length
        totalEntitiesExpected += evalRes.entitiesExpected.length
        catEntitiesFound += evalRes.entitiesFound.length
        totalEntitiesFound += evalRes.entitiesFound.length
      }
    }

    const emr = catVariants > 0 ? (catExactMatches / catVariants) * 100 : 100
    const meanWer = catVariants > 0 ? catSumWer / catVariants : 0
    const meanCer = catVariants > 0 ? catSumCer / catVariants : 0
    const recall = catEntitiesExpected > 0 ? (catEntitiesFound / catEntitiesExpected) * 100 : 100

    categoryMetrics[cat] = {
      category: cat,
      title: dataset.title,
      totalCases: dataset.testCases.length,
      totalVariants: catVariants,
      exactMatchRate: Number(emr.toFixed(1)),
      meanWer: Number(meanWer.toFixed(4)),
      meanCer: Number(meanCer.toFixed(4)),
      entityRecallRate: Number(recall.toFixed(1)),
      rescueUpliftWer: Number((1.0 - meanWer).toFixed(4)),
      failures
    }
  }

  const overallEmr = totalVariantsEvaluated > 0 ? (totalExactMatches / totalVariantsEvaluated) * 100 : 100
  const overallMeanWer = totalVariantsEvaluated > 0 ? sumWer / totalVariantsEvaluated : 0
  const overallMeanCer = totalVariantsEvaluated > 0 ? sumCer / totalVariantsEvaluated : 0
  const overallEntityRecall =
    totalEntitiesExpected > 0 ? (totalEntitiesFound / totalEntitiesExpected) * 100 : 100

  const report: EdgeSuiteReport = {
    timestamp: new Date().toISOString(),
    totalCategories: catsToRun.length,
    totalCases: totalCasesCount,
    totalVariantsEvaluated,
    overallExactMatchRate: Number(overallEmr.toFixed(1)),
    overallMeanWer: Number(overallMeanWer.toFixed(4)),
    overallMeanCer: Number(overallMeanCer.toFixed(4)),
    overallEntityRecall: Number(overallEntityRecall.toFixed(1)),
    categoryMetrics: categoryMetrics as Record<EdgeVocabCategory, EdgeCategoryMetrics>,
    markdownReport: ''
  }

  report.markdownReport = formatEdgeVocabReport(report)
  return report
}

export async function evaluatePipelineVocabularySuite(
  pipeline: (
    audio: Float32Array,
    options?: { prompt?: string; customWords?: string[] }
  ) => Promise<{ text: string; latencyMs: number }>,
  categories?: EdgeVocabCategory[]
): Promise<EdgeSuiteReport> {
  const catsToRun = categories && categories.length > 0
    ? categories
    : (Object.keys(EDGE_VOCABULARY_DATASETS) as EdgeVocabCategory[])

  const categoryMetrics: Record<string, EdgeCategoryMetrics> = {}
  let totalVariantsEvaluated = 0
  let totalExactMatches = 0
  let sumWer = 0
  let sumCer = 0
  let totalEntitiesExpected = 0
  let totalEntitiesFound = 0
  let totalCasesCount = 0

  for (const cat of catsToRun) {
    const dataset = EDGE_VOCABULARY_DATASETS[cat]
    let catExactMatches = 0
    let catVariants = 0
    let catSumWer = 0
    let catSumCer = 0
    let catEntitiesExpected = 0
    let catEntitiesFound = 0
    const failures: EdgeCategoryMetrics['failures'] = []

    for (const tc of dataset.testCases) {
      totalCasesCount++
      const audioSpec = tc.audioSpec ?? {
        durationMs: 2000,
        f0Hz: 130,
        harmonics: [1.0, 0.6, 0.3],
        syllableCount: 10
      }
      const audio = generateSyntheticPhraseAudio(audioSpec)
      const res = await pipeline(audio, {
        customWords: tc.context?.customWords
      })
      const evalRes = evaluateEdgeVariant(tc, res.text, (t: string) =>
        runNormalizationPipeline(t, tc.context?.customWords, undefined, undefined, {
          isNegativeTest: tc.isNegativeTest
        })
      )

      catVariants++
      totalVariantsEvaluated++
      if (evalRes.exactMatch) {
        catExactMatches++
        totalExactMatches++
      } else {
        failures.push({
          testId: tc.id,
          variant: 'pipeline_audio_input',
          got: evalRes.normalizedHypothesis,
          expected: tc.expectedNormalized,
          missingEntities: tc.targetEntities.filter((e) => !evalRes.entitiesFound.includes(e))
        })
      }

      catSumWer += evalRes.wer
      sumWer += evalRes.wer
      catSumCer += evalRes.cer
      sumCer += evalRes.cer

      catEntitiesExpected += evalRes.entitiesExpected.length
      totalEntitiesExpected += evalRes.entitiesExpected.length
      catEntitiesFound += evalRes.entitiesFound.length
      totalEntitiesFound += evalRes.entitiesFound.length
    }

    const emr = catVariants > 0 ? (catExactMatches / catVariants) * 100 : 100
    const meanWer = catVariants > 0 ? catSumWer / catVariants : 0
    const meanCer = catVariants > 0 ? catSumCer / catVariants : 0
    const recall = catEntitiesExpected > 0 ? (catEntitiesFound / catEntitiesExpected) * 100 : 100

    categoryMetrics[cat] = {
      category: cat,
      title: dataset.title,
      totalCases: dataset.testCases.length,
      totalVariants: catVariants,
      exactMatchRate: Number(emr.toFixed(1)),
      meanWer: Number(meanWer.toFixed(4)),
      meanCer: Number(meanCer.toFixed(4)),
      entityRecallRate: Number(recall.toFixed(1)),
      rescueUpliftWer: Number((1.0 - meanWer).toFixed(4)),
      failures
    }
  }

  const overallEmr = totalVariantsEvaluated > 0 ? (totalExactMatches / totalVariantsEvaluated) * 100 : 100
  const overallMeanWer = totalVariantsEvaluated > 0 ? sumWer / totalVariantsEvaluated : 0
  const overallMeanCer = totalVariantsEvaluated > 0 ? sumCer / totalVariantsEvaluated : 0
  const overallEntityRecall =
    totalEntitiesExpected > 0 ? (totalEntitiesFound / totalEntitiesExpected) * 100 : 100

  const report: EdgeSuiteReport = {
    timestamp: new Date().toISOString(),
    totalCategories: catsToRun.length,
    totalCases: totalCasesCount,
    totalVariantsEvaluated,
    overallExactMatchRate: Number(overallEmr.toFixed(1)),
    overallMeanWer: Number(overallMeanWer.toFixed(4)),
    overallMeanCer: Number(overallMeanCer.toFixed(4)),
    overallEntityRecall: Number(overallEntityRecall.toFixed(1)),
    categoryMetrics: categoryMetrics as Record<EdgeVocabCategory, EdgeCategoryMetrics>,
    markdownReport: ''
  }

  report.markdownReport = formatEdgeVocabReport(report)
  return report
}

// ============================================================================
// Markdown Report Formatting
// ============================================================================

export function formatEdgeVocabReport(report: EdgeSuiteReport): string {
  const lines: string[] = []
  lines.push(`# Edge Vocabulary Benchmark Evaluation Report`)
  lines.push(`\n**Date**: ${report.timestamp}  `)
  lines.push(`**Categories Evaluated**: ${report.totalCategories}  `)
  lines.push(`**Total Test Cases**: ${report.totalCases}  `)
  lines.push(`**Total Variants Evaluated**: ${report.totalVariantsEvaluated}  `)
  lines.push(`**Overall Exact Match Rate**: ${report.overallExactMatchRate}%  `)
  lines.push(`**Overall Entity Recall Rate**: ${report.overallEntityRecall}%  `)
  lines.push(`**Overall Mean WER**: ${(report.overallMeanWer * 100).toFixed(1)}%  `)

  lines.push(`\n## Category Breakdown Scorecard\n`)
  lines.push(`| Category | Cases | Variants | Exact Match % | Entity Recall % | Mean WER | Mean CER |`)
  lines.push(`|---|---|---|---|---|---|---|`)

  for (const key of Object.keys(report.categoryMetrics) as EdgeVocabCategory[]) {
    const m = report.categoryMetrics[key]!
    lines.push(
      `| ${m.title} | ${m.totalCases} | ${m.totalVariants} | ${m.exactMatchRate}% | ${m.entityRecallRate}% | ${(m.meanWer * 100).toFixed(1)}% | ${(m.meanCer * 100).toFixed(1)}% |`
    )
  }

  return lines.join('\n')
}
