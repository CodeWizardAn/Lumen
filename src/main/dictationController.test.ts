import { describe, expect, it, vi } from 'vitest'
import { DictationController } from './dictationController'
import type { DictationContext, TidyMode } from './dictationTidy'
import type { AnswerCard, DictationLanguagePreference } from '../shared/ipc'
import type { HumanTypist } from './typeAtCursor'

/** A held (or hands-free) dictation of these phrases, released: what got pasted, and what the tidy-up was asked. */
async function dictate(
  phrases: string[],
  tidy: (heardText: string, mode: TidyMode) => Promise<string | null>,
  language: DictationLanguagePreference = 'as-spoken',
  handsFree = false,
  /** True keeps every dictation on the device, which is what decides the mode now. */
  zeroCloud = false
): Promise<{ pasted: string[]; asked: string[] }> {
  const pasted: string[] = []
  const asked: string[] = []
  const typist = { enqueuePaste: (text: string) => pasted.push(text) } as unknown as HumanTypist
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
    async (heardText, mode) => {
      asked.push(`${mode}: ${heardText}`)
      return tidy(heardText, mode)
    },
    () => language,
    async () => null,
    async () => null,
    () => undefined,
    undefined,
    () => zeroCloud
  )
  if (handsFree) {
    controller.tapped()
    controller.tapped()
  } else controller.holdStarted()
  for (const text of phrases) controller.handleEvent({ kind: 'committed', text })
  if (handsFree) controller.tapped()
  else controller.holdEnded()
  controller.handleEvent({ kind: 'finished', fallbackRecording: null })
  // The paste is queued after the focused-field check and the tidy-up settle.
  await vi.waitFor(() => expect(pasted.length).toBeGreaterThan(1))
  return { pasted, asked }
}

describe('a held dictation', () => {
  it('is tidied once, whole, when it holds a spoken correction', async () => {
    const { pasted, asked } = await dictate(['Send the deck to Sarah by Thursday,', 'wait no, Friday.'], async () => 'Send the deck to Sarah by Friday.')
    expect(asked).toEqual(['tidy: Send the deck to Sarah by Thursday, wait no, Friday.'])
    expect(pasted.join('')).toBe('Send the deck to Sarah by Friday. ')
  })

  it('is pasted as heard when the tidy-up is slow or unavailable', async () => {
    const { pasted } = await dictate(['Send the deck to Sarah by Thursday,', 'wait no, Friday.'], async () => null)
    expect(pasted.join('')).toBe('Send the deck to Sarah by Thursday, wait no, Friday. ')
  })

  it('is cleaned on the device, and never sent off, when no model may be used', async () => {
    const { pasted, asked } = await dictate(
      ['Can you send me the report by Friday?'],
      async (text, mode) => (mode === 'local' ? text : 'never used'),
      'as-spoken',
      false,
      true
    )
    // 'local' never leaves the machine; asking for 'tidy' or 'english' would be a round trip.
    expect(asked).toEqual(['local: Can you send me the report by Friday?'])
    expect(pasted.join('')).toBe('Can you send me the report by Friday? ')
  })

  it('is written as English when they chose that and it sounds like Hindi', async () => {
    const { pasted, asked } = await dictate(['haan bhai main kal tak bhej dunga'], async () => "Yes bro, I'll send it by tomorrow.", 'english')
    expect(asked).toEqual(['english: haan bhai main kal tak bhej dunga'])
    expect(pasted.join('')).toBe("Yes bro, I'll send it by tomorrow. ")
  })

  it('stays as spoken when they did not choose English', async () => {
    const { pasted, asked } = await dictate(
      ['haan bhai main kal tak bhej dunga'],
      async (text, mode) => (mode === 'english' ? 'should never be written as English' : text),
      'as-spoken'
    )
    expect(asked).toEqual(['tidy: haan bhai main kal tak bhej dunga'])
    expect(pasted.join('')).toBe('haan bhai main kal tak bhej dunga ')
  })

  it('stays as spoken when the English rewrite is slow or unavailable', async () => {
    const { pasted } = await dictate(['haan bhai main kal tak bhej dunga'], async () => null, 'english')
    expect(pasted.join('')).toBe('haan bhai main kal tak bhej dunga ')
  })
})

describe('a hands-free dictation', () => {
  it('writes each Hindi phrase as English, in the order they were said', async () => {
    const answers: Record<string, string> = { 'kal bhejunga bhai': "I'll send it tomorrow, bro.", 'aur parso milte hain': 'And we meet the day after.' }
    const { pasted, asked } = await dictate(
      ['kal bhejunga bhai', 'And that is all.', 'aur parso milte hain'],
      async (heardText) => answers[heardText] ?? null,
      'english',
      true
    )
    // Every phrase is now cleaned on the device too, which it was not before.
    expect(asked.filter((entry) => entry.startsWith('english: '))).toEqual([
      'english: kal bhejunga bhai',
      'english: aur parso milte hain'
    ])
    expect(pasted.join('')).toBe("I'll send it tomorrow, bro. And that is all. And we meet the day after. ")
  })

  it('delivers the audio clip to onDictated when finished', async () => {
    let capturedAudio: { bytes: Uint8Array; mediaType: string; durationMs: number } | undefined
    let capturedText = ''
    const typist = { enqueuePaste: () => {} } as unknown as HumanTypist
    const controller = new DictationController(
      'device',
      () => {},
      () => {},
      () => {},
      typist,
      () => {},
      async () => 'editable',
      () => {},
      (text, audio) => {
        capturedText = text
        capturedAudio = audio
      },
      async () => null,
      () => 'as-spoken'
    )
    controller.holdStarted()
    controller.handleEvent({ kind: 'committed', text: 'Notes for today' })
    controller.holdEnded()
    const fakeAudio = new ArrayBuffer(8)
    controller.handleEvent({
      kind: 'finished',
      fallbackRecording: null,
      recording: { audio: fakeAudio, mimeType: 'audio/webm', durationMs: 2500 }
    })
    await vi.waitFor(() => expect(capturedText).toBe('Notes for today'))
    expect(capturedAudio).toBeDefined()
    expect(capturedAudio?.durationMs).toBe(2500)
    expect(capturedAudio?.mediaType).toBe('audio/webm')
    expect(capturedAudio?.bytes.byteLength).toBe(8)
  })
})

describe('the app a dictation was spoken to', () => {
  /** Dictates a phrase into `origin`, and reports how each piece of text was handed to the typist. */
  async function dictateFrom(origin: { bundleId: string; appName: string; pid?: number } | null): Promise<Array<{ text: string; targetApp?: string }>> {
    const handed: Array<{ text: string; targetApp?: string }> = []
    const typist = {
      enqueuePaste: (text: string, options: { targetApp?: string } = {}) => handed.push({ text, targetApp: options.targetApp })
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
      async () => null,
      () => 'as-spoken',
      async () => origin
    )
    controller.holdStarted()
    controller.handleEvent({ kind: 'committed', text: 'the server is up.' })
    controller.holdEnded()
    controller.handleEvent({ kind: 'finished', fallbackRecording: null })
    await vi.waitFor(() => expect(handed.length).toBeGreaterThan(1))
    return handed
  }

  it('goes with the words, so they never land in a window switched to meanwhile', async () => {
    const handed = await dictateFrom({ bundleId: 'com.apple.Notes', appName: 'Notes', pid: 42 })
    expect(handed.map((piece) => piece.targetApp)).toEqual(['com.apple.Notes', 'com.apple.Notes'])
    expect(handed.map((piece) => piece.text).join('')).toBe('the server is up. ')
  })

  it('is left out when it could not be told, so dictation pastes as it always has', async () => {
    const handed = await dictateFrom(null)
    expect(handed.every((piece) => piece.targetApp === undefined)).toBe(true)
    expect(handed.map((piece) => piece.text).join('')).toBe('the server is up. ')
  })
})

describe('dictating in a different app from last time', () => {
  /** Two dictations in a row, in `firstApp` then `secondApp`: what was typed, and the cards shown for the second. */
  async function dictateTwice(firstApp: string, secondApp: string) {
    const pasted: Array<{ text: string; targetApp?: string }> = []
    const cards: AnswerCard[] = []
    let origin = firstApp
    const typist = {
      enqueuePaste: (text: string, options: { targetApp?: string } = {}) => pasted.push({ text, targetApp: options.targetApp })
    } as unknown as HumanTypist
    const controller = new DictationController(
      'device',
      () => {},
      () => {},
      () => {},
      typist,
      () => {},
      async () => 'editable',
      (card) => cards.push(card),
      () => {},
      async () => null,
      () => 'as-spoken',
      async () => ({ bundleId: origin, appName: origin === 'com.apple.Notes' ? 'Notes' : 'Terminal', pid: 7 })
    )
    const dictateOnce = async (expected: number) => {
      controller.holdStarted()
      controller.handleEvent({ kind: 'committed', text: 'the server is up.' })
      controller.holdEnded()
      controller.handleEvent({ kind: 'finished', fallbackRecording: null })
      await vi.waitFor(() => expect(pasted.length).toBeGreaterThanOrEqual(expected))
    }
    await dictateOnce(2)
    const cardsAfterFirst = cards.length
    origin = secondApp
    await dictateOnce(4)
    return { pasted, cardsForSecond: cards.slice(cardsAfterFirst) }
  }

  it('types where they started and offers the words to the app they came from', async () => {
    const { pasted, cardsForSecond } = await dictateTwice('com.apple.Notes', 'com.apple.Terminal')
    // The words still go to the app spoken to, not the one they came from.
    expect(pasted.slice(2).map((piece) => piece.targetApp)).toEqual(['com.apple.Terminal', 'com.apple.Terminal'])
    // And a card offers them, so they can be put in Notes too.
    const drafts = cardsForSecond.filter((card): card is Extract<AnswerCard, { kind: 'draft' }> => card.kind === 'draft')
    expect(drafts.length).toBeGreaterThan(0)
    expect(drafts.at(-1)?.text).toBe('the server is up.')
    expect(drafts.at(-1)?.title).toBe('Dictation · Insert it in another app')
  })

  it('shows no card when they have not moved since last time', async () => {
    const { pasted, cardsForSecond } = await dictateTwice('com.apple.Notes', 'com.apple.Notes')
    expect(pasted.slice(2).map((piece) => piece.targetApp)).toEqual(['com.apple.Notes', 'com.apple.Notes'])
    expect(cardsForSecond).toEqual([])
  })
})

describe('the caption while the words go into an app they have left', () => {
  /** A hands-free dictation where the front app changes as `front` says; reports every caption shown. */
  async function captionsWhileDictating(front: () => string | null) {
    const captions: Array<string | null> = []
    const controller = new DictationController(
      'device',
      (content) => captions.push(content.kind === 'buddy' ? content.caption : null),
      () => {},
      () => {},
      { enqueuePaste: () => {} } as unknown as HumanTypist,
      () => {},
      async () => 'editable',
      () => {},
      () => {},
      async () => null,
      () => 'as-spoken',
      async () => ({ bundleId: 'com.apple.Notes', appName: 'Notes', pid: 7 }),
      async () => front()
    )
    controller.tapped()
    controller.tapped()
    return { captions, controller }
  }

  it('says where the words are going once they are in another app', async () => {
    let front = 'com.apple.Notes'
    const { captions, controller } = await captionsWhileDictating(() => front)
    // In the app being dictated to: the caption is the usual one.
    await vi.waitFor(() => expect(captions.some((caption) => caption?.includes('listening'))).toBe(true))
    expect(captions.some((caption) => caption?.includes('typing in'))).toBe(false)
    front = 'com.apple.Terminal'
    await vi.waitFor(() => expect(captions.at(-1)).toBe('typing in Notes…'), { timeout: 2_000 })
    // Back in it, and it stops saying so: they can see the words land now.
    front = 'com.apple.Notes'
    await vi.waitFor(() => expect(captions.at(-1)).not.toBe('typing in Notes…'), { timeout: 2_000 })
    controller.tapped()
  })

  it('says nothing about it when it cannot tell which app is in front', async () => {
    const { captions, controller } = await captionsWhileDictating(() => null)
    await vi.waitFor(() => expect(captions.length).toBeGreaterThan(0))
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(captions.some((caption) => caption?.includes('typing in'))).toBe(false)
    controller.tapped()
  })
})

describe('active window context forwarded into tidy', () => {
  it('passes active window context into tidy during held dictation', async () => {
    let capturedContext: DictationContext | null | undefined
    let capturedMode: TidyMode | undefined
    let capturedText: string | undefined
    const typist = { enqueuePaste: () => {} } as unknown as HumanTypist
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
      async (heardText, mode, context) => {
        capturedText = heardText
        capturedMode = mode
        capturedContext = context
        return 'Send the deck to Sarah by Friday.'
      },
      () => 'as-spoken',
      async () => ({
        bundleId: 'com.todesktop.Cursor',
        appName: 'Cursor',
        frontApp: 'Cursor IDE',
        windowTitle: 'dictationController.ts — wisey',
        selectedText: 'interface DictationOrigin'
      }),
      async () => null,
      () => undefined,
      undefined,
      // A model may be used, which is what 'tidy' below depends on.
      () => false
    )
    controller.holdStarted()
    controller.handleEvent({ kind: 'committed', text: 'Send the deck to Sarah by Thursday,' })
    controller.handleEvent({ kind: 'committed', text: 'wait no, Friday.' })
    controller.holdEnded()
    controller.handleEvent({ kind: 'finished', fallbackRecording: null })
    await vi.waitFor(() => expect(capturedContext).toBeDefined())
    expect(capturedText).toBe('Send the deck to Sarah by Thursday, wait no, Friday.')
    expect(capturedMode).toBe('tidy')
    expect(capturedContext).toEqual({
      frontApp: 'Cursor IDE',
      windowTitle: 'dictationController.ts — wisey',
      selectedText: 'interface DictationOrigin'
    })
  })

  it('falls back to appName when frontApp is not specified', async () => {
    let capturedContext: DictationContext | null | undefined
    const typist = { enqueuePaste: () => {} } as unknown as HumanTypist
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
      async (_heardText, _mode, context) => {
        capturedContext = context
        return 'Send the deck by Friday.'
      },
      () => 'as-spoken',
      async () => ({
        bundleId: 'com.apple.Notes',
        appName: 'Notes',
        windowTitle: 'Meeting Notes'
      })
    )
    controller.holdStarted()
    controller.handleEvent({ kind: 'committed', text: 'Send the deck by Thursday, wait no, Friday.' })
    controller.holdEnded()
    controller.handleEvent({ kind: 'finished', fallbackRecording: null })
    await vi.waitFor(() => expect(capturedContext).toBeDefined())
    expect(capturedContext).toEqual({
      frontApp: 'Notes',
      windowTitle: 'Meeting Notes'
    })
  })

  it('passes context into tidy for hands-free Hinglish phrases', async () => {
    const receivedContexts: Array<DictationContext | null | undefined> = []
    const typist = { enqueuePaste: () => {} } as unknown as HumanTypist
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
      async (_heardText, _mode, context) => {
        receivedContexts.push(context)
        return 'I will send it tomorrow bro'
      },
      () => 'english',
      async () => ({
        bundleId: 'com.tinyspeck.slackmacgap',
        appName: 'Slack',
        windowTitle: '#general — Wisey Team'
      })
    )
    controller.tapped()
    controller.tapped()
    controller.handleEvent({ kind: 'committed', text: 'kal bhejunga bhai' })
    controller.tapped()
    controller.handleEvent({ kind: 'finished', fallbackRecording: null })
    await vi.waitFor(() => expect(receivedContexts.length).toBeGreaterThan(0))
    expect(receivedContexts[0]).toEqual({
      frontApp: 'Slack',
      windowTitle: '#general — Wisey Team'
    })
  })

  it('provides null fields when captureOrigin returns null', async () => {
    let capturedContext: DictationContext | null | undefined
    const typist = { enqueuePaste: () => {} } as unknown as HumanTypist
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
      async (_heardText, _mode, context) => {
        capturedContext = context
        return 'Send it by Friday.'
      },
      () => 'as-spoken',
      async () => null
    )
    controller.holdStarted()
    controller.handleEvent({ kind: 'committed', text: 'Send it by Thursday, wait no, Friday.' })
    controller.holdEnded()
    controller.handleEvent({ kind: 'finished', fallbackRecording: null })
    await vi.waitFor(() => expect(capturedContext).toBeDefined())
    expect(capturedContext).toEqual({
      frontApp: null,
      windowTitle: null
    })
  })
})

describe('hardening module integration in dictation controller', () => {
  it('filters out hallucinated streaming phrases like "Thank you for watching!"', async () => {
    const pasted: string[] = []
    const typist = { enqueuePaste: (text: string) => pasted.push(text) } as unknown as HumanTypist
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
      async () => null,
      () => 'english'
    )
    controller.holdStarted()
    controller.handleEvent({ kind: 'committed', text: 'Thank you for watching!' })
    controller.holdEnded()
    controller.handleEvent({ kind: 'finished', fallbackRecording: null })

    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(pasted).toEqual([])
  })

  it('collapses autoregressive repetition loops in streaming phrases', async () => {
    const pasted: string[] = []
    const typist = { enqueuePaste: (text: string) => pasted.push(text) } as unknown as HumanTypist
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
      async () => null,
      () => 'english'
    )
    controller.holdStarted()
    controller.handleEvent({ kind: 'committed', text: 'kumpit, kumpit, kumpit, kumpit' })
    controller.holdEnded()
    controller.handleEvent({ kind: 'finished', fallbackRecording: null })

    await vi.waitFor(() => expect(pasted.length).toBeGreaterThan(0))
    const fullText = pasted.join('')
    expect(fullText).toContain('kumpit,')
    expect(fullText).not.toContain('kumpit, kumpit, kumpit')
  })

  it('spells a misheard name the way the screen in front of them spells it', async () => {
    const pasted: string[] = []
    const typist = { enqueuePaste: (text: string) => pasted.push(text) } as unknown as HumanTypist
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
      async () => null,
      () => 'english',
      // The identifier is not known to the app: it is on the screen they are dictating into,
      // spelled the way the file is spelled. Nothing is spelled from a list in the source.
      async () => ({
        bundleId: 'com.example.app',
        appName: 'Example',
        screenWords: ['whisperServerDaemon']
      })
    )
    controller.holdStarted()
    // Spoken as separate words, and the last one misheard.
    controller.handleEvent({ kind: 'committed', text: 'whisper server demn' })
    controller.holdEnded()
    controller.handleEvent({ kind: 'finished', fallbackRecording: null })

    await vi.waitFor(() => expect(pasted.length).toBeGreaterThan(0))
    expect(pasted.join('')).toContain('whisperServerDaemon')
  })
})

