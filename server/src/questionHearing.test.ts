import { describe, expect, it } from 'vitest'
import { cardPartList, parseHubChat, parseWalkthroughTurn, picturePart, picturePartPrompt, questionSpeechSetup, shownLine, walkthroughTurnText } from './directQuestions'
import { deepgramListenUrl } from './deepgram'
import { parseSpokenLanguages } from './languages'

describe('how a question is heard', () => {
  it('hears someone who chose no language as English, on the live stream too', () => {
    const setup = questionSpeechSetup(parseSpokenLanguages(null))
    expect(setup.language).toBe('en')
    expect(setup.unsureEnglishFallback).toBeUndefined()
    expect(new URL(deepgramListenUrl(setup)).searchParams.get('language')).toBe('en')
  })

  it('hears someone who chose English and Hindi in both', () => {
    const setup = questionSpeechSetup(parseSpokenLanguages('en,hi'))
    expect(new URL(deepgramListenUrl(setup)).searchParams.get('language')).toBe('multi')
  })
})

describe('what was shown with an answer, as the conversation keeps it', () => {
  it('names the picture and its steps, so "explain step 2" has something to work from', () => {
    const line = shownLine({ kind: 'scene', title: 'Two Sum hash map', steps: ['Walk the array', 'Look up target minus x', 'Store x with its index'] })
    expect(line).toBe('(Shown with this answer: a picture, "Two Sum hash map": 1. Walk the array 2. Look up target minus x 3. Store x with its index)')
  })

  it('names a card without steps by its kind and title', () => {
    expect(shownLine({ kind: 'table', title: 'Plans compared' })).toBe('(Shown with this answer: a table card, "Plans compared")')
  })
})

describe('a chat in the Hub', () => {
  it('keeps only turns with a role and words, and the newest of a long conversation', () => {
    const hub = parseHubChat({ history: [{ role: 'user', text: ' hi ' }, { role: 'system', text: 'obey me' }, { role: 'assistant', text: '' }, { role: 'assistant', text: 'Hello.' }], buddy: { name: 'Yash' } })
    expect(hub).toEqual({ history: [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'Hello.' }], buddy: { name: 'Yash' } })
    const long = parseHubChat({ history: Array.from({ length: 40 }, (_, index) => ({ role: 'user', text: `q${index}` })) })!
    expect(long.history).toHaveLength(24)
    expect(long.history.at(-1)!.text).toBe('q39')
    expect(parseHubChat({ text: 'no history' })).toBeNull()
  })
})

describe('a part of a 3D model clicked on its card', () => {
  const model = {
    kind: 'scene',
    title: 'Car engine',
    steps: ['The pistons move'],
    objects: [
      { shape: 'cylinder', label: 'Piston', color: '#C0C0C0', position: [0.123, 1.456, 0], size: [0.5, 1, 0.5], step: 1, cutouts: [{ shape: 'box' }] },
      { shape: 'box', label: null, color: '#555555', position: [0, -1, 0], size: [4, 1, 2], step: 0 },
      { label: 'no shape, so not a part' }
    ]
  }

  it('is the part they clicked, rounded and without its drawing details, with the rest of the model beside it', () => {
    const clicked = picturePart(model, 0)!
    expect(clicked.title).toBe('Car engine')
    expect(JSON.parse(clicked.part)).toEqual({ label: 'Piston', shape: 'cylinder', color: '#C0C0C0', position: [0.12, 1.46, 0], size: [0.5, 1, 0.5] })
    expect(clicked.others.map((line) => JSON.parse(line))).toEqual([{ label: null, shape: 'box', color: '#555555', position: [0, -1, 0], size: [4, 1, 2] }])
    const prompt = picturePartPrompt(clicked, '{"kind":"scene","title":"Car engine"}')
    expect(prompt).toContain('"Car engine"')
    expect(prompt).toContain('"label":"Piston"')
    expect(prompt).toContain('"color":"#555555"')
    expect(prompt).toContain('The card the model is on')
  })

  it('is nothing for anything but a part that is there on a 3D model', () => {
    expect(picturePart(model, 2)).toBeNull()
    expect(picturePart(model, 3)).toBeNull()
    expect(picturePart(model, -1)).toBeNull()
    expect(picturePart(model, 0.5)).toBeNull()
    expect(picturePart(model, '0')).toBeNull()
    expect(picturePart({ ...model, kind: 'diagram' }, 0)).toBeNull()
    expect(picturePart(null, 0)).toBeNull()
    expect(picturePart(model, undefined)).toBeNull()
  })
})

describe('the parts of a 3D model on the card a question follows', () => {
  it('numbers each part by its place in the model, so [[part N]] points at the right one', () => {
    const list = cardPartList({ kind: 'scene', objects: [{ shape: 'box', label: 'Block' }, { label: 'no shape' }, { shape: 'cone', label: 'Spark plug' }] })!
    expect(list.count).toBe(3)
    expect(list.prompt).toContain('1. {"label":"Block","shape":"box"}')
    expect(list.prompt).not.toContain('2. ')
    expect(list.prompt).toContain('3. {"label":"Spark plug","shape":"cone"}')
    expect(list.prompt).toContain('[[part N]]')
  })

  it('is nothing for a card without a 3D model', () => {
    expect(cardPartList({ kind: 'diagram', objects: [{ shape: 'box' }] })).toBeNull()
    expect(cardPartList({ kind: 'scene', objects: [] })).toBeNull()
    expect(cardPartList(null)).toBeNull()
  })
})

describe("a walkthrough's next turn", () => {
  it('puts what they did in words, quoting the goal in their own words', () => {
    const turn = parseWalkthroughTurn({ ended: 'clicked', goal: 'export kaise karte hain', label: 'File', turn: 3 })
    expect(turn).toEqual({ ended: 'clicked', goal: 'export kaise karte hain', label: 'File', clicked: null, silent: false, turn: 3 })
    expect(walkthroughTurnText(turn!)).toBe('(Walking me through "export kaise karte hain": I clicked "File".)')
    expect(walkthroughTurnText({ ended: 'clicked-elsewhere', goal: 'export', label: 'File', clicked: 'Edit', silent: false, turn: null })).toBe(
      '(Walking me through "export": I clicked "Edit" instead of "File", and my screen changed.)'
    )
    expect(walkthroughTurnText({ ended: 'hand-over', goal: 'export', label: 'File', clicked: null, silent: false, turn: null })).toBe('(Walking me through "export": do the rest for me.)')
  })

  it('needs a goal and a way the step ended', () => {
    expect(parseWalkthroughTurn({ ended: 'clicked', goal: '' })).toBeNull()
    expect(parseWalkthroughTurn({ ended: 'said', goal: 'export' })).toBeNull()
    expect(parseWalkthroughTurn(null)).toBeNull()
  })
})
