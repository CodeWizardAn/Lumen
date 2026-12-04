import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'
import {
  collapseRepetitiveArtifacts,
  createWavHeader,
  DEFAULT_BEAM_SIZE,
  DICTATION_STYLE_SENTENCE,
  DEFAULT_BEST_OF,
  DEFAULT_ENTROPY_THRESHOLD,
  DEFAULT_LOGPROB_THRESHOLD,
  DEFAULT_MAX_CONTEXT,
  DEFAULT_NO_SPEECH_THRESHOLD,
  DEFAULT_SUPPRESS_REGEX,
  DEFAULT_THREADS,
  ensureWavBuffer,
  inferenceTimeoutFor,
  isMadeOfHints,
  wavDurationMs,
  formatSpokenDeveloperEntities,
  formatSpokenPunctuation,
  getWhisperCliPath,
  setWhisperCliPath,
  transcribeAudio
} from './localWhisper'
import { buildPrimingPrompt } from './dictationPhonetics'

describe('localWhisper', () => {
  let testDir: string
  let mockCliPath: string
  let mockModelPath: string

  beforeEach(() => {
    testDir = join(os.tmpdir(), `local-whisper-test-${Date.now()}-${Math.random().toString(36).slice(2)}`)
    mkdirSync(testDir, { recursive: true })

    mockCliPath = join(testDir, 'whisper-cli')
    writeFileSync(mockCliPath, '#!/bin/sh\nexit 0\n', { mode: 0o755 })

    mockModelPath = join(testDir, 'ggml-base.bin')
    writeFileSync(mockModelPath, 'mock-model-data')

    setWhisperCliPath(mockCliPath)
  })

  afterEach(() => {
    setWhisperCliPath(null)
    try {
      if (existsSync(testDir)) {
        rmSync(testDir, { recursive: true, force: true })
      }
    } catch {}
  })

  describe('time limits and hint echoes', () => {
    it('reads a clip length from its header and gives a long clip proportionally more time', () => {
      const twoMinutes = Buffer.alloc(16000 * 2 * 120)
      expect(Math.round(wavDurationMs(twoMinutes))).toBe(120_000)
      const short = inferenceTimeoutFor(Buffer.alloc(16000 * 2 * 5))
      const long = inferenceTimeoutFor(twoMinutes)
      expect(short).toBeLessThan(long)
      expect(long).toBeGreaterThan(120_000)
    })

    it('flags a transcript made only of the screen words it was primed with, and nothing else', () => {
      const hints = ['Explain keyframe easing', 'with a diagram', 'VSCode']
      expect(isMadeOfHints('Explain keyframe easing with a diagram', hints)).toBe(true)
      expect(isMadeOfHints('Rename the keyframe easing helper', hints)).toBe(false)
      expect(isMadeOfHints('Okay.', hints)).toBe(false)
      expect(isMadeOfHints('Explain keyframe easing', [])).toBe(false)
    })
  })

  describe('createWavHeader and ensureWavBuffer', () => {
    it('creates a standard 44-byte WAV header with 16kHz mono 16-bit specs', () => {
      const header = createWavHeader(1000, 16000, 1, 16)
      expect(header.length).toBe(44)
      expect(header.subarray(0, 4).toString('ascii')).toBe('RIFF')
      expect(header.readUInt32LE(4)).toBe(36 + 1000)
      expect(header.subarray(8, 12).toString('ascii')).toBe('WAVE')
      expect(header.subarray(12, 16).toString('ascii')).toBe('fmt ')
      expect(header.readUInt32LE(16)).toBe(16) // PCM format size
      expect(header.readUInt16LE(20)).toBe(1) // PCM format code
      expect(header.readUInt16LE(22)).toBe(1) // 1 channel (mono)
      expect(header.readUInt32LE(24)).toBe(16000) // Sample rate 16000 Hz
      expect(header.readUInt32LE(28)).toBe(32000) // Byte rate (16000 * 1 * 2)
      expect(header.readUInt16LE(32)).toBe(2) // Block align (1 * 2)
      expect(header.readUInt16LE(34)).toBe(16) // 16 bits per sample
      expect(header.subarray(36, 40).toString('ascii')).toBe('data')
      expect(header.readUInt32LE(40)).toBe(1000) // Data length
    })

    it('passes existing RIFF/WAV buffers through without prepending extra header', () => {
      const existingWav = Buffer.concat([createWavHeader(100), Buffer.alloc(100)])
      const result = ensureWavBuffer(existingWav)
      expect(result.length).toBe(existingWav.length)
      expect(result).toEqual(existingWav)
    })

    it('wraps raw PCM buffers with a 44-byte WAV header', () => {
      const rawPcm = Buffer.alloc(3200) // 100ms of 16kHz 16-bit audio
      const result = ensureWavBuffer(rawPcm)
      expect(result.length).toBe(44 + 3200)
      expect(result.subarray(0, 4).toString('ascii')).toBe('RIFF')
      expect(result.readUInt32LE(40)).toBe(3200)
    })

    it('accepts Uint8Array as input and converts to Buffer', () => {
      const uint8 = new Uint8Array([1, 2, 3, 4])
      const result = ensureWavBuffer(uint8)
      expect(Buffer.isBuffer(result)).toBe(true)
      expect(result.length).toBe(44 + 4)
    })
  })

  describe('collapseRepetitiveArtifacts', () => {
    it('returns empty string for empty, whitespace, or punctuation-only input', () => {
      expect(collapseRepetitiveArtifacts('')).toBe('')
      expect(collapseRepetitiveArtifacts('   ')).toBe('')
      expect(collapseRepetitiveArtifacts('...')).toBe('')
      expect(collapseRepetitiveArtifacts('?!')).toBe('')
    })

    it('strips known Whisper silence hallucinations', () => {
      expect(collapseRepetitiveArtifacts('Thank you for watching.')).toBe('')
      expect(collapseRepetitiveArtifacts('Thanks for watching!')).toBe('')
      expect(collapseRepetitiveArtifacts('Please subscribe to my channel.')).toBe('')
      expect(collapseRepetitiveArtifacts('Please like and subscribe')).toBe('')
      expect(collapseRepetitiveArtifacts('Subtitles by the Amara.org community')).toBe('')
      expect(collapseRepetitiveArtifacts('All rights reserved.')).toBe('')
    })

    it('strips bracketed and parenthesized non-speech tokens', () => {
      expect(collapseRepetitiveArtifacts('[BLANK_AUDIO]')).toBe('')
      expect(collapseRepetitiveArtifacts('[MUSIC] (applause)')).toBe('')
      expect(collapseRepetitiveArtifacts('[music] Hello world [applause]')).toBe('Hello world')
    })

    it('collapses single-word repetition loops (>= 3 repeats) into 1 occurrence', () => {
      expect(collapseRepetitiveArtifacts('URL URL URL URL')).toBe('URL')
      expect(collapseRepetitiveArtifacts('the the the the')).toBe('the')
      expect(collapseRepetitiveArtifacts('Please check URL URL URL and confirm')).toBe('Please check URL and confirm')
    })

    it('preserves valid 2-word repetitions in natural English', () => {
      expect(collapseRepetitiveArtifacts('He had had lunch.')).toBe('He had had lunch.')
      expect(collapseRepetitiveArtifacts('I knew that that was wrong.')).toBe('I knew that that was wrong.')
    })

    it('collapses multi-word phrase loops (>= 3 repeats)', () => {
      expect(collapseRepetitiveArtifacts('you know you know you know')).toBe('you know')
      expect(collapseRepetitiveArtifacts('what I mean what I mean what I mean')).toBe('what I mean')
    })

    it('collapses punctuation loops', () => {
      expect(collapseRepetitiveArtifacts('Wait........... what??????')).toBe('Wait. what?')
    })
  })

  describe('formatSpokenPunctuation', () => {
    it('returns empty string for empty input', () => {
      expect(formatSpokenPunctuation('')).toBe('')
      expect(formatSpokenPunctuation('   ')).toBe('')
    })

    it('translates spoken comma, period, question mark, exclamation point', () => {
      expect(formatSpokenPunctuation('Hello comma how are you question mark')).toBe('Hello, how are you?')
      expect(formatSpokenPunctuation('Watch out exclamation point')).toBe('Watch out!')
      expect(formatSpokenPunctuation('This is finished full stop')).toBe('This is finished.')
    })

    it('protects natural usage of period (e.g. time period, period of time)', () => {
      expect(formatSpokenPunctuation('This was a difficult time period for everyone period')).toBe(
        'This was a difficult time period for everyone.'
      )
      expect(formatSpokenPunctuation('Over a period of two years comma sales grew period')).toBe(
        'Over a period of two years, sales grew.'
      )
    })

    it('translates spoken new line and new paragraph', () => {
      expect(formatSpokenPunctuation('Item one new line item two')).toBe('Item one\nitem two')
      expect(formatSpokenPunctuation('Intro new paragraph next section')).toBe('Intro\n\nnext section')
    })

    it('translates spoken colon and semicolon while protecting medical terms', () => {
      expect(formatSpokenPunctuation('Here are the notes colon first comma second')).toBe(
        'Here are the notes: first, second'
      )
      expect(formatSpokenPunctuation('We tested the system semicolon everything worked')).toBe(
        'We tested the system; everything worked'
      )
      expect(formatSpokenPunctuation('Colon screening is important period')).toBe(
        'Colon screening is important.'
      )
    })

    it('translates spoken quotes', () => {
      expect(formatSpokenPunctuation('He said open quote hello close quote period')).toBe(
        'He said "hello".'
      )
    })
  })

  describe('formatSpokenDeveloperEntities', () => {
    it('returns empty string for empty or whitespace input', () => {
      expect(formatSpokenDeveloperEntities('')).toBe('')
      expect(formatSpokenDeveloperEntities('   ')).toBe('')
    })

    it('translates spoken CLI flags (dash bs 1, dash bo 1, dash t 4, and general dash flag number)', () => {
      expect(formatSpokenDeveloperEntities('dash bs 1')).toBe('-bs 1')
      expect(formatSpokenDeveloperEntities('dash bs one')).toBe('-bs 1')
      expect(formatSpokenDeveloperEntities('dash bo 1')).toBe('-bo 1')
      expect(formatSpokenDeveloperEntities('dash bo one')).toBe('-bo 1')
      expect(formatSpokenDeveloperEntities('dash t 4')).toBe('-t 4')
      expect(formatSpokenDeveloperEntities('dash t four')).toBe('-t 4')
      expect(formatSpokenDeveloperEntities('dash p 8080')).toBe('-p 8080')
      expect(formatSpokenDeveloperEntities('dash mc 0')).toBe('-mc 0')
      expect(formatSpokenDeveloperEntities('dash port 3000')).toBe('-port 3000')
      expect(formatSpokenDeveloperEntities('run with dash bs 1 and dash bo 1 and dash t 4')).toBe(
        'run with -bs 1 and -bo 1 and -t 4'
      )
    })

    it('translates ElevenLabs spoken variants (11 labs, eleven labs, 11 Labs, elevenlabs)', () => {
      expect(formatSpokenDeveloperEntities('11 labs')).toBe('ElevenLabs')
      expect(formatSpokenDeveloperEntities('eleven labs')).toBe('ElevenLabs')
      expect(formatSpokenDeveloperEntities('11 Labs')).toBe('ElevenLabs')
      expect(formatSpokenDeveloperEntities('elevenlabs')).toBe('ElevenLabs')
      expect(formatSpokenDeveloperEntities('synthesize audio using 11 labs API')).toBe(
        'synthesize audio using ElevenLabs API'
      )
    })

    it('translates staging branch spoken variants (stage in branch, stageing branch, staying branch)', () => {
      expect(formatSpokenDeveloperEntities('stage in branch')).toBe('staging branch')
      expect(formatSpokenDeveloperEntities('stageing branch')).toBe('staging branch')
      expect(formatSpokenDeveloperEntities('staying branch')).toBe('staging branch')
      expect(formatSpokenDeveloperEntities('please merge this PR into the staying branch')).toBe(
        'please merge this PR into the staging branch'
      )
      expect(formatSpokenDeveloperEntities('pushing latest commits to stage in branch')).toBe(
        'pushing latest commits to staging branch'
      )
    })

    it('translates Redis spoken variants (red is, read is, redis) in context and standalone', () => {
      // Standalone
      expect(formatSpokenDeveloperEntities('red is')).toBe('Redis')
      expect(formatSpokenDeveloperEntities('read is')).toBe('Redis')
      expect(formatSpokenDeveloperEntities('redis')).toBe('Redis')
      expect(formatSpokenDeveloperEntities('Redis')).toBe('Redis')

      // Context: followed by cache/database/queue/server/instance/store
      expect(formatSpokenDeveloperEntities('red is cache')).toBe('Redis cache')
      expect(formatSpokenDeveloperEntities('read is database')).toBe('Redis database')
      expect(formatSpokenDeveloperEntities('read is queue')).toBe('Redis queue')
      expect(formatSpokenDeveloperEntities('read is store')).toBe('Redis store')
      expect(formatSpokenDeveloperEntities('red is server')).toBe('Redis server')
      expect(formatSpokenDeveloperEntities('read is instance')).toBe('Redis instance')

      // Preceded by technical verbs / prepositions
      expect(formatSpokenDeveloperEntities('connect to red is server')).toBe('connect to Redis server')
      expect(formatSpokenDeveloperEntities('we are deploying on read is')).toBe('we are deploying on Redis')
      expect(formatSpokenDeveloperEntities('using red is for session storage')).toBe('using Redis for session storage')

      // List / comma boundaries
      expect(formatSpokenDeveloperEntities('PostgreSQL, read is, and MongoDB')).toBe(
        'PostgreSQL, Redis, and MongoDB'
      )

      // Ordinary English preservation
      expect(formatSpokenDeveloperEntities('the apple which is red is sweet')).toBe(
        'the apple which is red is sweet'
      )
    })

    it('translates Supabase spoken variants (super base, soopa base, superbase, supabase)', () => {
      expect(formatSpokenDeveloperEntities('super base')).toBe('Supabase')
      expect(formatSpokenDeveloperEntities('soopa base')).toBe('Supabase')
      expect(formatSpokenDeveloperEntities('superbase')).toBe('Supabase')
      expect(formatSpokenDeveloperEntities('supabase')).toBe('Supabase')
      expect(formatSpokenDeveloperEntities('connect to super base auth service')).toBe(
        'connect to Supabase auth service'
      )
    })

    it('translates GraphQL spoken variants (graph ql, graph q l, graphql)', () => {
      expect(formatSpokenDeveloperEntities('graph ql')).toBe('GraphQL')
      expect(formatSpokenDeveloperEntities('graph q l')).toBe('GraphQL')
      expect(formatSpokenDeveloperEntities('graphql')).toBe('GraphQL')
      expect(formatSpokenDeveloperEntities('fetch user schema via graph ql query')).toBe(
        'fetch user schema via GraphQL query'
      )
    })

    it('translates JWT spoken variants (jot token, j w t, jay double u tee, jwt)', () => {
      expect(formatSpokenDeveloperEntities('jot token')).toBe('JWT token')
      expect(formatSpokenDeveloperEntities('jot tokens')).toBe('JWT tokens')
      expect(formatSpokenDeveloperEntities('j w t')).toBe('JWT')
      expect(formatSpokenDeveloperEntities('jay double u tee')).toBe('JWT')
      expect(formatSpokenDeveloperEntities('jwt')).toBe('JWT')
      expect(formatSpokenDeveloperEntities('verify the jot token on every request')).toBe(
        'verify the JWT token on every request'
      )
      expect(formatSpokenDeveloperEntities('decode incoming j w t payload')).toBe(
        'decode incoming JWT payload'
      )
    })

    it('converts multi-entity developer speech accurately in a single utterance', () => {
      const input =
        'set dash bs 1 and dash bo 1 with dash t 4 and test 11 labs on staying branch with red is cache, super base, graph ql, and jot token'
      const expected =
        'set -bs 1 and -bo 1 with -t 4 and test ElevenLabs on staging branch with Redis cache, Supabase, GraphQL, and JWT token'
      expect(formatSpokenDeveloperEntities(input)).toBe(expected)
    })
  })

  describe('prompt terms and CLI path management', () => {
    it('primes nothing the speaker has no reason to say', () => {
      // A list of technology names and Hindi words used to be primed on every dictation
      // that supplied nothing else. Whisper leans towards writing down what it is shown,
      // so it wrote them down whether or not anyone said them, and a bare list of terms
      // measured 29.7% word error rate against 25.7% for sending no prompt at all. With
      // no vocabulary to offer, the style sentence goes on its own.
      expect(buildPrimingPrompt([], [], [])).toBe('')
      expect(buildPrimingPrompt([], [], ['whisperServerDaemon'])).toBe('whisperServerDaemon')
    })

    it('allows setting and resetting custom whisper-cli path', () => {
      setWhisperCliPath('/custom/path/to/whisper-cli')
      expect(getWhisperCliPath()).toBe('/custom/path/to/whisper-cli')

      setWhisperCliPath(null)
      expect(getWhisperCliPath()).not.toBe('/custom/path/to/whisper-cli')
    })

    it('exports the decoding parameters measured best over fixtures/dictation', () => {
      expect(DEFAULT_MAX_CONTEXT).toBe(-1)
      expect(DEFAULT_ENTROPY_THRESHOLD).toBe(2.60)
      expect(DEFAULT_LOGPROB_THRESHOLD).toBe(-1.00)
      expect(DEFAULT_NO_SPEECH_THRESHOLD).toBe(0.60)
      expect(DEFAULT_SUPPRESS_REGEX).toBe(
        '^(\\[.*\\]|\\(.*\\)|Thank you for watching.*|Please subscribe.*)$'
      )
      expect(DEFAULT_BEAM_SIZE).toBe(5)
      expect(DEFAULT_BEST_OF).toBe(5)
      expect(DEFAULT_THREADS).toBe(4)
    })
  })

  describe('transcribeAudio inference', () => {
    it('throws error when audio is empty', async () => {
      await expect(transcribeAudio(Buffer.alloc(0))).rejects.toThrow('No audio data provided')
    })

    it('throws error when whisper-cli executable is missing', async () => {
      setWhisperCliPath(join(testDir, 'non-existent-cli'))
      const audio = Buffer.from('RIFF mock wav data')
      await expect(transcribeAudio(audio, { modelPath: mockModelPath })).rejects.toThrow(
        /whisper-cli executable not found/
      )
    })

    it('throws error when whisper model file is missing', async () => {
      const audio = Buffer.from('RIFF mock wav data')
      await expect(
        transcribeAudio(audio, { modelPath: join(testDir, 'missing-model.bin') })
      ).rejects.toThrow(/Whisper model file not found/)
    })

    it('executes whisper-cli with the measured default flags (-mc -1, -et 2.60, -lpt -1.00, -nth 0.60, -sns, -fa, -t 4, -bs 5, -bo 5)', async () => {
      let executedFile = ''
      let executedArgs: string[] = []

      const mockExecFile = (
        file: string,
        args: string[],
        _options: any,
        callback: (error: any, stdout: string, stderr: string) => void
      ) => {
        executedFile = file
        executedArgs = args

        const fIndex = args.indexOf('-f')
        const wavPath = args[fIndex + 1]
        const outputTxtPath = `${wavPath}.txt`
        writeFileSync(outputTxtPath, 'Haan bhai main code review kar dunga.')

        callback(
          null,
          'whisper_print_timings: load time = 50 ms\n',
          'whisper_full_with_state: auto-detected language: hi (p = 0.94)\n'
        )
      }

      const audio = Buffer.from('RIFF mock audio')
      const result = await transcribeAudio(audio, {
        whisperCliPath: mockCliPath,
        modelPath: mockModelPath,
        execFileImpl: mockExecFile as any
      })

      expect(executedFile).toBe(mockCliPath)

      // Model & audio
      expect(executedArgs[executedArgs.indexOf('-m') + 1]).toBe(mockModelPath)
      const wavArg = executedArgs[executedArgs.indexOf('-f') + 1]
      expect(wavArg).toContain('.wav')

      // Fast greedy decoding and thread pinning flags
      expect(executedArgs[executedArgs.indexOf('-t') + 1]).toBe('4')
      expect(executedArgs[executedArgs.indexOf('-bs') + 1]).toBe('5')
      expect(executedArgs[executedArgs.indexOf('-bo') + 1]).toBe('5')

      // Hardened flags
      expect(executedArgs[executedArgs.indexOf('-mc') + 1]).toBe('-1')
      expect(executedArgs[executedArgs.indexOf('-et') + 1]).toBe('2.60')
      expect(executedArgs[executedArgs.indexOf('-lpt') + 1]).toBe('-1.00')
      expect(executedArgs[executedArgs.indexOf('-nth') + 1]).toBe('0.60')
      expect(executedArgs).toContain('-sns')
      expect(executedArgs[executedArgs.indexOf('--suppress-regex') + 1]).toBe(DEFAULT_SUPPRESS_REGEX)
      expect(executedArgs).toContain('-fa')
      expect(executedArgs).not.toContain('-nfa')

      // The prompt opens with the style sentence and carries a short list of terms behind it. A name
      // written into the source is deliberately not among them: priming one makes Whisper write it
      // down whether or not it was said.
      const promptArg = executedArgs[executedArgs.indexOf('--prompt') + 1]
      expect(promptArg.startsWith(DICTATION_STYLE_SENTENCE)).toBe(true)
      expect(promptArg).not.toContain('Samsung Galaxy Security by Knox')

      expect(result.text).toBe('Haan bhai main code review kar dunga.')
      expect(result.language).toBe('hi')
      expect(result.durationMs).toBeGreaterThanOrEqual(1)

      // Temporary wav and txt files must be cleaned up
      expect(existsSync(wavArg)).toBe(false)
      expect(existsSync(`${wavArg}.txt`)).toBe(false)
    })

    it('allows overriding decoding parameters (maxContext, entropyThreshold, beamSize, bestOf, threads)', async () => {
      let executedArgs: string[] = []

      const mockExecFile = (
        _file: string,
        args: string[],
        _options: any,
        callback: (error: any, stdout: string, stderr: string) => void
      ) => {
        executedArgs = args
        const wavPath = args[args.indexOf('-f') + 1]
        writeFileSync(`${wavPath}.txt`, 'Custom params transcript')
        callback(null, '', '')
      }

      const audio = Buffer.from('RIFF mock audio')
      await transcribeAudio(audio, {
        whisperCliPath: mockCliPath,
        modelPath: mockModelPath,
        maxContext: 64,
        entropyThreshold: 2.40,
        logprobThreshold: -0.80,
        noSpeechThreshold: 0.50,
        suppressNonSpeechTokens: false,
        suppressRegex: '^CustomSuppression.*$',
        flashAttention: false,
        beamSize: 5,
        bestOf: 3,
        threads: 8,
        execFileImpl: mockExecFile as any
      })

      expect(executedArgs[executedArgs.indexOf('-t') + 1]).toBe('8')
      expect(executedArgs[executedArgs.indexOf('-bs') + 1]).toBe('5')
      expect(executedArgs[executedArgs.indexOf('-bo') + 1]).toBe('3')
      expect(executedArgs[executedArgs.indexOf('-mc') + 1]).toBe('64')
      expect(executedArgs[executedArgs.indexOf('-et') + 1]).toBe('2.40')
      expect(executedArgs[executedArgs.indexOf('-lpt') + 1]).toBe('-0.80')
      expect(executedArgs[executedArgs.indexOf('-nth') + 1]).toBe('0.50')
      expect(executedArgs).not.toContain('-sns')
      expect(executedArgs[executedArgs.indexOf('--suppress-regex') + 1]).toBe('^CustomSuppression.*$')
      expect(executedArgs).toContain('-nfa')
      expect(executedArgs).not.toContain('-fa')
    })

    it('supports dynamic prompt priming via customWords, appTerms, and screenWords', async () => {
      let executedArgs: string[] = []

      const mockExecFile = (
        _file: string,
        args: string[],
        _options: any,
        callback: (error: any, stdout: string, stderr: string) => void
      ) => {
        executedArgs = args
        const wavPath = args[args.indexOf('-f') + 1]
        writeFileSync(`${wavPath}.txt`, 'Dynamic prompt result')
        callback(null, '', '')
      }

      const audio = Buffer.from('RIFF mock audio')
      await transcribeAudio(audio, {
        whisperCliPath: mockCliPath,
        modelPath: mockModelPath,
        customWords: ['SuperApp'],
        appTerms: ['VS Code'],
        screenWords: ['TerminalBuffer'],
        execFileImpl: mockExecFile as any
      })

      const promptArg = executedArgs[executedArgs.indexOf('--prompt') + 1]
      // The style sentence comes first: terms placed instead of it taught Whisper to write in
      // fragments, and measured worse than sending no prompt at all. The terms still have to be there.
      expect(promptArg.startsWith(DICTATION_STYLE_SENTENCE)).toBe(true)
      expect(promptArg).toContain('SuperApp')
      expect(promptArg).toContain('VS Code')
      expect(promptArg).toContain('TerminalBuffer')
      expect(promptArg).not.toContain('Samsung Galaxy Security by Knox')
    })

    it('applies rescueProperNouns post-processing by default', async () => {
      const mockExecFile = (
        _file: string,
        args: string[],
        _options: any,
        callback: (error: any, stdout: string, stderr: string) => void
      ) => {
        const wavPath = args[args.indexOf('-f') + 1]
        writeFileSync(`${wavPath}.txt`, 'We are running Some sung galaxy security by knocks in production')
        callback(null, '', '')
      }

      const audio = Buffer.from('RIFF mock audio')
      const result = await transcribeAudio(audio, {
        whisperCliPath: mockCliPath,
        modelPath: mockModelPath,
        execFileImpl: mockExecFile as any,
        // The spelling comes from a vocabulary source, never from a list inside the app.
        targetTerms: ['Samsung Galaxy Security by Knox']
      })

      expect(result.text).toBe('We are running Samsung Galaxy Security by Knox in production')
      expect(result.rawText).toBe('We are running Some sung galaxy security by knocks in production')
    })

    it('allows disabling rescueProperNouns via options.rescueProperNouns: false', async () => {
      const mockExecFile = (
        _file: string,
        args: string[],
        _options: any,
        callback: (error: any, stdout: string, stderr: string) => void
      ) => {
        const wavPath = args[args.indexOf('-f') + 1]
        writeFileSync(`${wavPath}.txt`, 'We are running Some sung galaxy security by knocks in production')
        callback(null, '', '')
      }

      const audio = Buffer.from('RIFF mock audio')
      const result = await transcribeAudio(audio, {
        whisperCliPath: mockCliPath,
        modelPath: mockModelPath,
        rescueProperNouns: false,
        execFileImpl: mockExecFile as any
      })

      expect(result.text).toBe('We are running Some sung galaxy security by knocks in production')
      expect(result.rawText).toBe('We are running Some sung galaxy security by knocks in production')
    })

    it('strips non-speech audio bracket markers if any slip through decoder', async () => {
      const mockExecFile = (
        _file: string,
        args: string[],
        _options: any,
        callback: (error: any, stdout: string, stderr: string) => void
      ) => {
        const wavPath = args[args.indexOf('-f') + 1]
        writeFileSync(`${wavPath}.txt`, '[BLANK_AUDIO] Normal spoken phrase [MUSIC]')
        callback(null, '', '')
      }

      const audio = Buffer.from('RIFF mock audio')
      const result = await transcribeAudio(audio, {
        whisperCliPath: mockCliPath,
        modelPath: mockModelPath,
        execFileImpl: mockExecFile as any
      })

      expect(result.text).toBe('Normal spoken phrase')
    })

    it('falls back to stdout if .txt output file is not created', async () => {
      const mockExecFile = (
        _file: string,
        _args: string[],
        _options: any,
        callback: (error: any, stdout: string, stderr: string) => void
      ) => {
        callback(
          null,
          'Transcribed text from stdout directly',
          'whisper_full_with_state: auto-detected language: en (p = 0.99)\n'
        )
      }

      const audio = Buffer.from('RIFF mock audio')
      const result = await transcribeAudio(audio, {
        whisperCliPath: mockCliPath,
        modelPath: mockModelPath,
        execFileImpl: mockExecFile as any
      })

      expect(result.text).toBe('Transcribed text from stdout directly')
      expect(result.language).toBe('en')
    })

    it('allows overriding prompt and language explicitly', async () => {
      let executedArgs: string[] = []

      const mockExecFile = (
        _file: string,
        args: string[],
        _options: any,
        callback: (error: any, stdout: string, stderr: string) => void
      ) => {
        executedArgs = args
        const wavPath = args[args.indexOf('-f') + 1]
        writeFileSync(`${wavPath}.txt`, 'Custom prompt transcript')
        callback(null, '', '')
      }

      const audio = Buffer.from('RIFF mock audio')
      const result = await transcribeAudio(audio, {
        whisperCliPath: mockCliPath,
        modelPath: mockModelPath,
        prompt: 'Custom Developer Vocabulary: GraphQL, Prisma',
        language: 'en',
        execFileImpl: mockExecFile as any
      })

      expect(executedArgs[executedArgs.indexOf('--prompt') + 1]).toBe(
        'Custom Developer Vocabulary: GraphQL, Prisma'
      )
      expect(executedArgs[executedArgs.indexOf('-l') + 1]).toBe('en')
      expect(result.text).toBe('Custom prompt transcript')
      expect(result.language).toBe('en')
    })

    it('cleans up temporary audio file when child process fails', async () => {
      let tempWavPath = ''

      const mockExecFile = (
        _file: string,
        args: string[],
        _options: any,
        callback: (error: any, stdout: string, stderr: string) => void
      ) => {
        tempWavPath = args[args.indexOf('-f') + 1]
        callback(new Error('Process crashed'), '', 'Signal SIGSEGV')
      }

      const audio = Buffer.from('RIFF mock audio')
      await expect(
        transcribeAudio(audio, {
          whisperCliPath: mockCliPath,
          modelPath: mockModelPath,
          execFileImpl: mockExecFile as any
        })
      ).rejects.toThrow(/whisper-cli failed/)

      // Verify temp file is cleaned up even on crash
      expect(existsSync(tempWavPath)).toBe(false)
    })

    it('applies collapseRepetitiveArtifacts and formatSpokenPunctuation to transcription output', async () => {
      const mockExecFile = (
        _file: string,
        args: string[],
        _options: any,
        callback: (error: any, stdout: string, stderr: string) => void
      ) => {
        const wavPath = args[args.indexOf('-f') + 1]
        writeFileSync(
          `${wavPath}.txt`,
          'Hello world comma this is great exclamation point URL URL URL URL'
        )
        callback(null, '', '')
      }

      const audio = Buffer.from('RIFF mock audio')
      const result = await transcribeAudio(audio, {
        whisperCliPath: mockCliPath,
        modelPath: mockModelPath,
        execFileImpl: mockExecFile as any
      })

      expect(result.text).toBe('Hello world, this is great! URL')
    })

    it('allows disabling collapseRepetitions and formatSpokenPunctuation', async () => {
      const mockExecFile = (
        _file: string,
        args: string[],
        _options: any,
        callback: (error: any, stdout: string, stderr: string) => void
      ) => {
        const wavPath = args[args.indexOf('-f') + 1]
        writeFileSync(
          `${wavPath}.txt`,
          'Hello comma URL URL URL'
        )
        callback(null, '', '')
      }

      const audio = Buffer.from('RIFF mock audio')
      const result = await transcribeAudio(audio, {
        whisperCliPath: mockCliPath,
        modelPath: mockModelPath,
        collapseRepetitions: false,
        formatSpokenPunctuation: false,
        execFileImpl: mockExecFile as any
      })

      expect(result.text).toBe('Hello comma URL URL URL')
    })

    it('formats spoken developer entities in transcribeAudio pipeline by default', async () => {
      const mockExecFile = (
        _file: string,
        args: string[],
        _options: any,
        callback: (error: any, stdout: string, stderr: string) => void
      ) => {
        const wavPath = args[args.indexOf('-f') + 1]
        writeFileSync(
          `${wavPath}.txt`,
          'Please run dash bs 1 and test 11 labs on staying branch with red is cache comma super base comma graph ql comma and jot token'
        )
        callback(null, '', '')
      }

      const audio = Buffer.from('RIFF mock audio')
      const result = await transcribeAudio(audio, {
        whisperCliPath: mockCliPath,
        modelPath: mockModelPath,
        execFileImpl: mockExecFile as any
      })

      expect(result.text).toBe(
        'Please run -bs 1 and test ElevenLabs on staging branch with Redis cache, Supabase, GraphQL, and JWT token'
      )
    })

    it('allows disabling formatSpokenDeveloperEntities via options.formatDeveloperEntities: false', async () => {
      const mockExecFile = (
        _file: string,
        args: string[],
        _options: any,
        callback: (error: any, stdout: string, stderr: string) => void
      ) => {
        const wavPath = args[args.indexOf('-f') + 1]
        writeFileSync(
          `${wavPath}.txt`,
          'dash bs 1 and 11 labs'
        )
        callback(null, '', '')
      }

      const audio = Buffer.from('RIFF mock audio')
      const result = await transcribeAudio(audio, {
        whisperCliPath: mockCliPath,
        modelPath: mockModelPath,
        formatDeveloperEntities: false,
        execFileImpl: mockExecFile as any
      })

      expect(result.text).toBe('dash bs 1 and 11 labs')
    })

    it('passes -ng flag when noGpu: true or useGpu: false', async () => {
      let executedArgs: string[] = []
      const mockExecFile = (
        _file: string,
        args: string[],
        _options: any,
        callback: (error: any, stdout: string, stderr: string) => void
      ) => {
        executedArgs = args
        const wavPath = args[args.indexOf('-f') + 1]
        writeFileSync(`${wavPath}.txt`, 'Transcribed with no GPU')
        callback(null, '', '')
      }

      const audio = Buffer.from('RIFF mock audio')
      await transcribeAudio(audio, {
        whisperCliPath: mockCliPath,
        modelPath: mockModelPath,
        noGpu: true,
        execFileImpl: mockExecFile as any
      })

      expect(executedArgs).toContain('-ng')
    })

    it('parses acceleration telemetry from stderr for CoreML and Metal', async () => {
      const mockExecFile = (
        _file: string,
        args: string[],
        _options: any,
        callback: (error: any, stdout: string, stderr: string) => void
      ) => {
        const wavPath = args[args.indexOf('-f') + 1]
        writeFileSync(`${wavPath}.txt`, 'Fast CoreML inference')
        const fakeStderr = `whisper_init_state: loading Core ML model
whisper_init_state: Core ML model loaded
system_info: COREML = 1 | MTL : EMBED_LIBRARY = 1
using MTL0 backend`
        callback(null, '', fakeStderr)
      }

      const audio = Buffer.from('RIFF mock audio')
      const result = await transcribeAudio(audio, {
        whisperCliPath: mockCliPath,
        modelPath: mockModelPath,
        execFileImpl: mockExecFile as any
      })

      expect(result.acceleration).toBeDefined()
      expect(result.acceleration?.coreMlLoaded).toBe(true)
      expect(result.acceleration?.coreMlFallback).toBe(false)
      expect(result.acceleration?.metalActive).toBe(true)
      expect(result.acceleration?.cpuFallback).toBe(false)
    })

    it('parses CoreML fallback and CPU telemetry when CoreML fails to load', async () => {
      const mockExecFile = (
        _file: string,
        args: string[],
        _options: any,
        callback: (error: any, stdout: string, stderr: string) => void
      ) => {
        const wavPath = args[args.indexOf('-f') + 1]
        writeFileSync(`${wavPath}.txt`, 'CPU fallback inference')
        const fakeStderr = `whisper_init_state: failed to load Core ML model
using Accelerate backend`
        callback(null, '', fakeStderr)
      }

      const audio = Buffer.from('RIFF mock audio')
      const result = await transcribeAudio(audio, {
        whisperCliPath: mockCliPath,
        modelPath: mockModelPath,
        execFileImpl: mockExecFile as any
      })

      expect(result.acceleration).toBeDefined()
      expect(result.acceleration?.coreMlLoaded).toBe(false)
      expect(result.acceleration?.coreMlFallback).toBe(true)
      expect(result.acceleration?.cpuFallback).toBe(true)
    })

    it('destutters subword stutters and strips silence outro phrases via collapseRepetitiveArtifacts', () => {
      expect(collapseRepetitiveArtifacts('w-w-what did you say?')).toBe('what did you say?')
      expect(collapseRepetitiveArtifacts('Thank you very much.')).toBe('')
      expect(collapseRepetitiveArtifacts('See you soon.')).toBe('')
      expect(collapseRepetitiveArtifacts('All rights reserved.')).toBe('')
      expect(collapseRepetitiveArtifacts('Thank you so much for watching.')).toBe('')
    })
  })
})
