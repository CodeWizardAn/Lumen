import { describe, expect, it, vi } from 'vitest'
import {
  enhanceDictatedText,
  calculateTextDiff,
  detectIntent,
  stripFillerSpeech,
  maskTechnicalTokens,
  restoreTechnicalTokens,
  formatList,
  formatEmail,
  polishProseGrammar,
  getEnhanceSystemPrompt,
  buildEnhancePrompt,
  setGlobalLlmEnhanceHook,
  type DictationContext
} from './dictationEnhance'
import { DictationController } from './dictationController'
import type { HumanTypist } from './typeAtCursor'
import type { DaemonClient } from './daemonClient'

describe('Filler Speech Stripping', () => {
  it('strips common verbal fillers (uh, um, matlab, so let\'s say, you know)', () => {
    const raw = "so let's say uh um 1 is to change UI, matlab 2 is to make components visible, you know"
    const { text, stripped } = stripFillerSpeech(raw)
    expect(stripped).toBe(true)
    expect(text).toBe('1 is to change UI, 2 is to make components visible')
  })

  it('strips "like" when used as a verbal filler', () => {
    const raw = 'We need to, like, fix the navigation bar'
    const { text, stripped } = stripFillerSpeech(raw)
    expect(stripped).toBe(true)
    expect(text).toBe('We need to, fix the navigation bar')

    const raw2 = 'It was like really fast'
    expect(stripFillerSpeech(raw2).text).toBe('It was really fast')

    const raw3 = 'We want to like refactor this module'
    expect(stripFillerSpeech(raw3).text).toBe('We want to refactor this module')
  })

  it('does NOT strip "like" in legitimate comparisons or verb usage', () => {
    const raw = 'I like coding in TypeScript and using tools like Vite'
    const { text, stripped } = stripFillerSpeech(raw)
    expect(stripped).toBe(false)
    expect(text).toBe('I like coding in TypeScript and using tools like Vite')
  })
})

describe('Technical Token Preservation', () => {
  it('preserves URLs, camelCase, snake_case, CLI flags, and file extensions verbatim', () => {
    const raw = 'check dictationController.ts and see if fetchUserData() works with https://api.wisey.dev and user_id via --prompt flag'
    const { masked, tokens } = maskTechnicalTokens(raw)

    expect(tokens.size).toBeGreaterThanOrEqual(5)
    expect(masked).not.toContain('dictationController.ts')
    expect(masked).not.toContain('https://api.wisey.dev')

    const restored = restoreTechnicalTokens(masked, tokens)
    expect(restored).toBe(raw)
  })

  it('preserves screen words passed via context', () => {
    const screenWords = ['DaemonClient', 'kAXSelectedTextAttribute', 'GeminiNano']
    const raw = 'connect to daemonclient and read kAXSelectedTextAttribute using gemininano'
    const { masked, tokens } = maskTechnicalTokens(raw, screenWords)

    const restored = restoreTechnicalTokens(masked, tokens)
    expect(restored).toContain('kAXSelectedTextAttribute')
  })
})

describe('Intent Detection', () => {
  it('detects list intent from numbered cues', () => {
    expect(detectIntent('1 is to change UI, 2 is to make components visible')).toBe('list')
    expect(detectIntent('first is to test, second is to deploy')).toBe('list')
    expect(detectIntent('step 1 initialize project, step 2 run build')).toBe('list')
    expect(detectIntent('bullet point check logs next point restart server')).toBe('list')
  })

  it('detects email intent from greeting and sign-off', () => {
    expect(detectIntent('hey Sarah thanks for the update let me know when you are free best Shraddha')).toBe('email')
    expect(detectIntent('Hi team please review the pull request thanks')).toBe('email')
    expect(detectIntent('Good morning Alex attached is the report regards')).toBe('email')
  })

  it('detects email intent from active application context', () => {
    const context: DictationContext = { frontApp: 'Microsoft Outlook', windowTitle: 'Compose' }
    expect(detectIntent('Please find the attached invoice for this month and let me know if you have questions', context)).toBe('email')
  })

  it('defaults to prose for standard sentences', () => {
    expect(detectIntent('We need to optimize the database queries for next release.')).toBe('prose')
    expect(detectIntent('How do we configure Vitest in this project?')).toBe('prose')
  })
})

describe('List Formatting', () => {
  it('formats numbered list from "1 is to ..., 2 is to ..."', () => {
    const input = '1 is to change UI, 2 is to make components visible'
    const { formatted, isNumbered } = formatList(input)
    expect(isNumbered).toBe(true)
    expect(formatted).toBe('1. Change UI\n2. Make components visible')
  })

  it('formats numbered list with intro clause', () => {
    const input = 'Here are the steps: 1 is to change UI, 2 is to make components visible'
    const { formatted } = formatList(input)
    expect(formatted).toBe('Here are the steps:\n1. Change UI\n2. Make components visible')
  })

  it('formats ordinals into numbered list', () => {
    const input = 'first, review the pull request. Second, run test suite. Third, deploy.'
    const { formatted } = formatList(input)
    expect(formatted).toBe('1. Review the pull request.\n2. Run test suite.\n3. Deploy.')
  })

  it('formats bulleted list from bullet cues', () => {
    const input = 'bullet point check server logs next point restart the daemon'
    const { formatted, isNumbered } = formatList(input)
    expect(isNumbered).toBe(false)
    expect(formatted).toBe('- Check server logs\n- Restart the daemon')
  })
})

describe('Email Formatting', () => {
  it('formats email with greeting, body, and sign-off', () => {
    const input = 'hey Sarah thanks for sending the update let me know when you are free best Shraddha'
    const formatted = formatEmail(input)
    expect(formatted).toBe('Hey Sarah,\n\nThanks for sending the update. Let me know when you are free.\n\nBest,\nShraddha')
  })

  it('formats email with simple closing without sign-off name', () => {
    const input = 'Hi John please review the PR thanks'
    const formatted = formatEmail(input)
    expect(formatted).toBe('Hi John,\n\nPlease review the PR.\n\nThanks,')
  })
})

describe('Prose Grammar Polish', () => {
  it('capitalizes pronoun "I" and contractions', () => {
    const input = "i think i'm ready and i'll test it before i've pushed"
    const polished = polishProseGrammar(input)
    expect(polished).toBe("I think I'm ready and I'll test it before I've pushed.")
  })

  it('fixes spacing around punctuation and ensures terminal punctuation', () => {
    const input = 'this is a test ,with bad spacing .what do you think'
    const polished = polishProseGrammar(input)
    expect(polished).toBe('This is a test, with bad spacing. What do you think?')
  })

  it('adds question mark to question sentence', () => {
    const input = 'can you help me with this task'
    expect(polishProseGrammar(input)).toBe('Can you help me with this task?')
  })
})

describe('Text Diff Calculation', () => {
  it('computes prefix, suffix, removed, and added segments correctly', () => {
    const oldText = '1 is to change UI, 2 is to make components visible'
    const newText = '1. Change UI\n2. Make components visible'
    const diff = calculateTextDiff(oldText, newText)

    expect(diff.prefix).toBe('1')
    expect(diff.suffix).toBe('ake components visible')
    expect(diff.removed).toBe(' is to change UI, 2 is to m')
    expect(diff.added).toBe('. Change UI\n2. M')
    // Verify reconstruction: prefix + added + suffix === newText
    expect(diff.prefix + diff.added + diff.suffix).toBe(newText)
  })

  it('handles identical texts', () => {
    const text = 'Nothing has changed.'
    const diff = calculateTextDiff(text, text)
    expect(diff.prefix).toBe(text)
    expect(diff.suffix).toBe('')
    expect(diff.removed).toBe('')
    expect(diff.added).toBe('')
  })
})

describe('End-to-End enhanceDictatedText', () => {
  it('transforms coordinator sample 1: "1 is to change UI, 2 is to make components visible"', async () => {
    const raw = '1 is to change UI, 2 is to make components visible'
    const result = await enhanceDictatedText(raw)

    expect(result.detectedIntent).toBe('list')
    expect(result.appliedRules).toContain('format-numbered-list')
    expect(result.enhancedText).toBe('1. Change UI\n2. Make components visible')
  })

  it('strips speech fillers while preserving technical tokens and formatting list', async () => {
    const raw = "so let's say uh 1 is to update dictationController.ts, matlab 2 is to test https://wisey.dev"
    const result = await enhanceDictatedText(raw)

    expect(result.appliedRules).toContain('strip-fillers')
    expect(result.appliedRules).toContain('preserve-tokens')
    expect(result.appliedRules).toContain('format-numbered-list')
    expect(result.enhancedText).toBe('1. Update dictationController.ts\n2. Test https://wisey.dev')
  })

  it('formats clean email with greeting and sign-off', async () => {
    const raw = 'hey John thanks for the update let me know when you are free best'
    const result = await enhanceDictatedText(raw)

    expect(result.detectedIntent).toBe('email')
    expect(result.appliedRules).toContain('format-email')
    expect(result.enhancedText).toBe('Hey John,\n\nThanks for the update. Let me know when you are free.\n\nBest,')
  })

  it('handles empty and whitespace strings gracefully', async () => {
    expect((await enhanceDictatedText('')).enhancedText).toBe('')
    expect((await enhanceDictatedText('   ')).enhancedText).toBe('')
  })

  it('supports custom LLM prompt hook and falls back when hook fails', async () => {
    const raw = 'just a test transcript'
    const mockLlm = vi.fn().mockResolvedValue('Custom polished transcript from LLM.')

    const result = await enhanceDictatedText(raw, undefined, { llmHook: mockLlm })
    expect(mockLlm).toHaveBeenCalledTimes(1)
    expect(result.appliedRules).toContain('llm-polish')
    expect(result.enhancedText).toBe('Custom polished transcript from LLM.')

    // When hook throws, fallback to heuristic
    const failingLlm = vi.fn().mockRejectedValue(new Error('LLM timeout'))
    const fallbackResult = await enhanceDictatedText('can you check this', undefined, { llmHook: failingLlm })
    expect(fallbackResult.enhancedText).toBe('Can you check this?')

    // Test global hook
    setGlobalLlmEnhanceHook(async (_prompt, text) => `Global hook: ${text}`)
    const globalRes = await enhanceDictatedText('hello world')
    expect(globalRes.enhancedText).toBe('Global hook: hello world')
    expect(globalRes.appliedRules).toContain('llm-polish')
    setGlobalLlmEnhanceHook(null)
  })

  it('provides system prompt and user enhance prompt builders', () => {
    const systemPrompt = getEnhanceSystemPrompt()
    expect(systemPrompt).toContain('THE SPEAKER IS NEVER TALKING TO YOU')

    const userPrompt = buildEnhancePrompt('my dictated words', {
      frontApp: 'Visual Studio Code',
      windowTitle: 'dictationEnhance.ts',
      screenWords: ['DictationController', 'Vitest']
    })
    expect(userPrompt).toContain('Active application: Visual Studio Code')
    expect(userPrompt).toContain('Screen vocabulary (preserve verbatim): DictationController, Vitest')
    expect(userPrompt).toContain('<transcript>\nmy dictated words\n</transcript>')
  })
})

describe('DictationController polishLastDictation wiring', () => {
  it('tracks lastTypedInfo and enhances last typed dictation cleanly', async () => {
    const pasted: string[] = []
    const replaced: Array<{ text: string; kind: string; options: any }> = []
    const typist = {
      enqueuePaste: (text: string) => pasted.push(text),
      enqueue: (text: string, kind: string, options: any) => replaced.push({ text, kind, options })
    } as unknown as HumanTypist

    const mockDaemon = {
      insertText: vi.fn().mockResolvedValue({ success: true, methodUsed: 'ax', elapsedMs: 5 })
    } as unknown as DaemonClient

    const controller = new DictationController(
      'device',
      () => {},
      () => {},
      () => {},
      typist,
      () => {},
      async () => 'editable',
      () => {},
      () => {},
      async (heardText, _mode, context) => {
        const localEnhanced = await enhanceDictatedText(heardText, context ?? undefined, { stripFillers: true })
        return localEnhanced.enhancedText || heardText
      },
      () => 'as-spoken',
      async () => ({ bundleId: 'com.apple.Notes', appName: 'Notes', pid: 1234 }),
      async () => 'com.apple.Notes',
      () => {},
      mockDaemon
    )

    // Dictate hands-free (which leaves text unpolished during streaming)
    controller.tapped()
    controller.tapped()
    controller.handleEvent({ kind: 'committed', text: '1 is to change UI, 2 is to make components visible' })
    controller.stopHandsFree()
    controller.handleEvent({ kind: 'finished', fallbackRecording: null })

    await vi.waitFor(() => expect(controller.lastTypedInfo).not.toBeNull())
    expect(controller.lastTypedInfo?.text).toContain('1 is to change UI, 2 is to make components visible')

    // Now trigger polishLastDictation()
    const polishResult = await controller.polishLastDictation()
    expect(polishResult).not.toBeNull()
    expect(polishResult?.success).toBe(true)
    expect(polishResult?.enhancedText).toBe('1. Change UI\n2. Make components visible')
    expect(polishResult?.appliedRules).toContain('format-numbered-list')

    // Daemon was called with the polished text
    expect(mockDaemon.insertText).toHaveBeenCalledWith(
      '1. Change UI\n2. Make components visible',
      1234,
      'auto'
    )

    // lastTypedInfo is updated to the polished text
    expect(controller.getLastTypedInfo()?.text).toBe('1. Change UI\n2. Make components visible')
  })

  it('falls back to typist replacement when daemon is unavailable', async () => {
    const pasted: string[] = []
    const replaced: Array<{ text: string; kind: string; options: any }> = []
    const typist = {
      enqueuePaste: (text: string) => pasted.push(text),
      enqueue: (text: string, kind: string, options: any) => replaced.push({ text, kind, options })
    } as unknown as HumanTypist

    const mockDaemon = {
      insertText: vi.fn().mockRejectedValue(new Error('daemon socket not found'))
    } as unknown as DaemonClient

    const controller = new DictationController(
      'device',
      () => {},
      () => {},
      () => {},
      typist,
      () => {},
      async () => 'editable',
      () => {},
      () => {},
      async (heardText, _mode, context) => {
        const localEnhanced = await enhanceDictatedText(heardText, context ?? undefined, { stripFillers: true })
        return localEnhanced.enhancedText || heardText
      },
      () => 'as-spoken',
      async () => ({ bundleId: 'com.apple.Notes', appName: 'Notes', pid: 1234 }),
      async () => 'com.apple.Notes',
      () => {},
      mockDaemon
    )

    // Dictate hands-free (leaves text unpolished during streaming)
    controller.tapped()
    controller.tapped()
    controller.handleEvent({ kind: 'committed', text: 'hey Sarah thanks for the update best' })
    controller.stopHandsFree()
    controller.handleEvent({ kind: 'finished', fallbackRecording: null })

    await vi.waitFor(() => expect(controller.lastTypedInfo).not.toBeNull())

    const polishResult = await controller.polishLastDictation()
    expect(polishResult?.success).toBe(true)
    expect(polishResult?.enhancedText).toBe('Hey Sarah,\n\nThanks for the update.\n\nBest,')

    // Typist enqueue was used as fallback
    expect(replaced.length).toBe(1)
    expect(replaced[0]?.kind).toBe('replace')
    expect(replaced[0]?.text).toBe('Hey Sarah,\n\nThanks for the update.\n\nBest,')
  })

  it('automatically enhances held dictation on release without requiring explicit polish', async () => {
    const pasted: string[] = []
    const typist = {
      enqueuePaste: (text: string) => pasted.push(text)
    } as unknown as HumanTypist

    const controller = new DictationController(
      'device',
      () => {},
      () => {},
      () => {},
      typist,
      () => {},
      async () => 'editable',
      () => {},
      () => {},
      async (heardText, _mode, context) => {
        const localEnhanced = await enhanceDictatedText(heardText, context ?? undefined, { stripFillers: true })
        return localEnhanced.enhancedText || heardText
      },
      () => 'as-spoken',
      async () => ({ bundleId: 'com.apple.Notes', appName: 'Notes', pid: 1234 }),
      async () => 'com.apple.Notes'
    )

    controller.holdStarted()
    controller.handleEvent({
      kind: 'committed',
      text: 'each API costs around $0.0045 so 10, 000 calls come to $45 or 3780 rupees'
    })
    controller.holdEnded()
    controller.handleEvent({ kind: 'finished', fallbackRecording: null })

    await vi.waitFor(() => expect(controller.lastTypedInfo).not.toBeNull())
    expect(controller.lastTypedInfo?.text).toBe(
      'Each API costs around $0.0045, so 10,000 calls come to $45 or ₹3,780.'
    )
  })

  it('returns null if there is no previous dictation to polish', async () => {
    const controller = new DictationController(
      'device',
      () => {},
      () => {},
      () => {},
      {} as unknown as HumanTypist,
      () => {},
      async () => 'editable',
      () => {},
      () => {}
    )

    const result = await controller.polishLastDictation()
    expect(result).toBeNull()
  })
})

describe('Post-processing formatting', () => {
  it('resolves spoken self-corrections ("November 19, sorry, November 14" -> "November 14")', async () => {
    const raw = 'The meeting is on November 19, sorry, November 14 at 3 PM'
    const res = await enhanceDictatedText(raw)
    expect(res.enhancedText).toContain('November 14 at 3 PM')
    expect(res.enhancedText).not.toContain('November 19')
  })

  it('formats spoken symbols and transfer rates ("hashtag INV..." -> "#INV...", "3GB per second" -> "3 GB/s")', async () => {
    const raw = 'check hashtag project123 with bandwidth 3.5 GB per second'
    const res = await enhanceDictatedText(raw)
    expect(res.enhancedText).toContain('#project123')
    expect(res.enhancedText).toContain('3.5 GB/s')
  })

  it('formats spoken currency ("₹1,42,575" and "$1,075.20" / "$1,705.20")', async () => {
    const raw = 'due for 1, 42 thousand five seventy-five rupees or one zero seven five.20 dollars'
    const res = await enhanceDictatedText(raw)
    expect(res.enhancedText).toContain('₹1,42,575')
    expect(res.enhancedText).toContain('$1,075.20')
  })

  it('handles the complex invoice test sentence end-to-end', async () => {
    const raw = 'Invoys hashtag INVVA 20268089 is due on November 19, sorry, November 14, 2026 for 1, 42 thousand five seventy-five rupees or one zero seven five.20 dollars at 3GB per second'
    const res = await enhanceDictatedText(raw)
    // "Invoys" is not corrected here any more. Putting a misheard word right belongs to the
    // vocabulary and the sound-alike matcher, which spell it from the speaker's own words and
    // their screen; this layer used to carry a replacement for each mishearing anybody had
    // noticed. The formatting below is what this layer is for.
    expect(res.enhancedText).toContain('#INV20268089')
    expect(res.enhancedText).toContain('November 14, 2026')
    expect(res.enhancedText).not.toContain('November 19')
    expect(res.enhancedText).toContain('₹1,42,575')
    expect(res.enhancedText).toContain('$1,075.20')
    expect(res.enhancedText).toContain('3 GB/s')
  })

  it('formats API pricing sentence with currency, split comma numbers, and clause conjunction', async () => {
    const raw = 'each API costs around $0.0045 so 10, 000 calls come to $45 or 3780 rupees'
    const res = await enhanceDictatedText(raw)
    expect(res.enhancedText).toBe('Each API costs around $0.0045, so 10,000 calls come to $45 or ₹3,780.')
  })
})
