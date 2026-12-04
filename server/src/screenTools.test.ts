import { describe, expect, it } from 'vitest'
import { MAX_PLAN_STEPS, parseAnnotations, PLAN_RUN_MAX_ACTIONS, PLAN_RUN_TOOLS, SCREEN_TOOLS, savedLine, SPEAK_ONLY, stepsGist, ToolCallCollector, toolCallToEvent, toolsForRequest, withoutMarks } from './screenTools'

describe('parseAnnotations', () => {
  it('reads marks, with boxes as 0..1 fractions', () => {
    const marks = parseAnnotations(JSON.stringify({ marks: [{ kind: 'arrow', label: 'the unknown', box: [100, 200, 300, 400] }] }))
    expect(marks).toEqual([{ kind: 'arrow', label: 'the unknown', box: { top: 0.1, left: 0.2, bottom: 0.3, right: 0.4 } }])
  })

  it('keeps the mistake tone', () => {
    expect(parseAnnotations(JSON.stringify({ marks: [{ kind: 'underline', label: '', box: [1, 1, 2, 2], tone: 'mistake' }] }))[0]?.tone).toBe('mistake')
  })

  it('drops marks with bad boxes or no label', () => {
    const marks = parseAnnotations(
      JSON.stringify({
        marks: [
          { kind: 'circle', label: 'upside down', box: [300, 0, 100, 10] },
          { kind: 'circle', label: 'three numbers', box: [1, 2, 3] },
          { kind: 'circle', label: 'not numbers', box: ['a', 'b', 'c', 'd'] },
          { kind: 'circle', label: '', box: [1, 1, 2, 2] },
          null
        ]
      })
    )
    expect(marks).toEqual([])
  })

  it('an unknown kind becomes a circle, and labels are kept short', () => {
    const [mark] = parseAnnotations(JSON.stringify({ marks: [{ kind: 'sparkle', label: 'x'.repeat(60), box: [1, 1, 2, 2] }] }))
    expect(mark?.kind).toBe('circle')
    expect(mark?.label).toHaveLength(40)
  })

  it('survives broken JSON', () => {
    expect(parseAnnotations('{"marks": [')).toEqual([])
    expect(parseAnnotations('')).toEqual([])
  })
})

describe('toolCallToEvent', () => {
  it('turns replace_text into a replace', () => {
    expect(toolCallToEvent('replace_text', JSON.stringify({ find: 'a - b', replace_with: 'a + b' }))).toMatchObject({ type: 'type-text', kind: 'replace', find: 'a - b', text: 'a + b', all: false })
  })

  it('allows replacing with nothing (a deletion), but not finding nothing', () => {
    expect(toolCallToEvent('replace_text', JSON.stringify({ find: 'debugger;', replace_with: '' }))).toMatchObject({ text: '' })
  })

  it('carries where the text is on screen, so the app can click into it instead of searching', () => {
    expect(toolCallToEvent('replace_text', JSON.stringify({ find: 'Monday', replace_with: 'Tuesday', text_box: [100, 250, 140, 400] }))).toMatchObject({
      kind: 'replace',
      target: { top: 0.1, left: 0.25, bottom: 0.14, right: 0.4 }
    })
  })

  it('replaces without a box when the model does not point at the text, or points at nothing', () => {
    expect(toolCallToEvent('replace_text', JSON.stringify({ find: 'Monday', replace_with: 'Tuesday' }))).toMatchObject({ target: null })
    expect(toolCallToEvent('replace_text', JSON.stringify({ find: 'Monday', replace_with: 'Tuesday', text_box: [100, 250, 100, 250] }))).toMatchObject({ target: null })
    expect(toolCallToEvent('replace_text', JSON.stringify({ find: '  ', replace_with: 'x' }))).toBeNull()
  })

  it('rejects a click without a usable box', () => {
    expect(toolCallToEvent('click', JSON.stringify({ label: 'Send' }))).toBeNull()
    expect(toolCallToEvent('click', JSON.stringify({ label: 'Send', box: [480, 720, 450, 750] }))).toBeNull()
  })

  it('turns click into a click action with tight bounding box and label', () => {
    expect(
      toolCallToEvent(
        'click',
        JSON.stringify({ label: 'like / heart icon', box: [450, 720, 480, 750] })
      )
    ).toEqual({
      type: 'action',
      action: {
        kind: 'click',
        label: 'like / heart icon',
        box: { top: 0.45, left: 0.72, bottom: 0.48, right: 0.75 },
        double: false,
        spokenCharsBefore: 0
      }
    })
  })

  it('handles normalized 0-1 bounding boxes and double-click', () => {
    expect(
      toolCallToEvent(
        'click',
        JSON.stringify({ box: [0.45, 0.72, 0.48, 0.75], double: true })
      )
    ).toEqual({
      type: 'action',
      action: {
        kind: 'click',
        label: '',
        box: { top: 0.45, left: 0.72, bottom: 0.48, right: 0.75 },
        double: true,
        spokenCharsBefore: 0
      }
    })
  })

  it('includes click in SCREEN_TOOLS and PLAN_RUN_TOOLS', () => {
    const names = (tools: unknown[]): string[] => tools.map((definition) => (definition as { function: { name: string } }).function.name)
    expect(names(SCREEN_TOOLS)).toContain('click')
    expect(names(PLAN_RUN_TOOLS)).toContain('click')
    expect(names(SCREEN_TOOLS)).toContain('scroll')
    expect(names(SCREEN_TOOLS)).toContain('new_tab')
  })

  it('turns scroll into a scroll action', () => {
    expect(toolCallToEvent('scroll', JSON.stringify({ direction: 'down', amount: 'half' }))).toEqual({
      type: 'action',
      action: { kind: 'scroll', direction: 'down', amount: 'half', spokenCharsBefore: 0 }
    })
    expect(toolCallToEvent('scroll', JSON.stringify({ direction: 'top' }))).toEqual({
      type: 'action',
      action: { kind: 'scroll', direction: 'top', amount: 'page', spokenCharsBefore: 0 }
    })
  })

  it('turns new_tab into a new-tab action', () => {
    expect(toolCallToEvent('new_tab', JSON.stringify({}))).toEqual({
      type: 'action',
      action: { kind: 'new-tab', spokenCharsBefore: 0 }
    })
    expect(toolCallToEvent('new_tab', JSON.stringify({ url: 'https://www.linkedin.com' }))).toEqual({
      type: 'action',
      action: { kind: 'new-tab', url: 'https://www.linkedin.com', spokenCharsBefore: 0 }
    })
    expect(toolCallToEvent('new_tab', JSON.stringify({ url: 'linkedin.com' }))).toEqual({
      type: 'action',
      action: { kind: 'new-tab', url: 'https://linkedin.com', spokenCharsBefore: 0 }
    })
    expect(toolCallToEvent('new_tab', JSON.stringify({ url: 'linkedin' }))).toEqual({
      type: 'action',
      action: { kind: 'new-tab', url: 'https://www.linkedin.com', spokenCharsBefore: 0 }
    })
  })

  it('normalizes URLs for open_url and new_tab', () => {
    expect(toolCallToEvent('open_url', JSON.stringify({ url: 'youtube.com' }))).toEqual({
      type: 'action',
      action: { kind: 'open-url', url: 'https://youtube.com', spokenCharsBefore: 0 }
    })
    expect(toolCallToEvent('open_url', JSON.stringify({ url: 'https://github.com' }))).toEqual({
      type: 'action',
      action: { kind: 'open-url', url: 'https://github.com', spokenCharsBefore: 0 }
    })
  })
})

describe('plans', () => {
  it('turns propose_plan into a plan card waiting for Go', () => {
    const event = toolCallToEvent('propose_plan', JSON.stringify({ title: 'Invoices into Sheets', steps: ['Copy the line items', ' ', 'Paste into the sheet', 'Email Rahul the total'] }))
    expect(event).toEqual({ type: 'card', card: { kind: 'plan', title: 'Invoices into Sheets', steps: ['Copy the line items', 'Paste into the sheet', 'Email Rahul the total'], state: 'proposed', done: 0 } })
  })

  it('needs a title and at least two steps, and keeps at most eight', () => {
    expect(toolCallToEvent('propose_plan', JSON.stringify({ title: 'One thing', steps: ['Do it'] }))).toBeNull()
    expect(toolCallToEvent('propose_plan', JSON.stringify({ steps: ['a', 'b'] }))).toBeNull()
    const long = toolCallToEvent('propose_plan', JSON.stringify({ title: 'Long', steps: Array.from({ length: 12 }, (_, index) => `step ${index}`) }))
    expect(long?.type === 'card' && long.card.kind === 'plan' ? long.card.steps : []).toHaveLength(MAX_PLAN_STEPS)
  })

  it('ticks a step off with step_done, within the plan', () => {
    expect(toolCallToEvent('step_done', JSON.stringify({ step: 2 }))).toEqual({ type: 'plan-step', step: 2 })
    expect(toolCallToEvent('step_done', JSON.stringify({ step: 0 }))).toBeNull()
    expect(toolCallToEvent('step_done', JSON.stringify({ step: 99 }))).toBeNull()
    expect(toolCallToEvent('step_done', JSON.stringify({ step: 'two' }))).toBeNull()
  })

  it('offers propose_plan normally, and step_done instead while doing a plan', () => {
    const names = (tools: unknown[]): string[] => tools.map((definition) => (definition as { function: { name: string } }).function.name)
    expect(names(SCREEN_TOOLS)).toContain('propose_plan')
    expect(names(SCREEN_TOOLS)).not.toContain('step_done')
    expect(names(PLAN_RUN_TOOLS)).toContain('step_done')
    expect(names(PLAN_RUN_TOOLS)).not.toContain('propose_plan')
  })

  it('offers the scrap tools only to an app that has a scrapbook', () => {
    const names = (tools: unknown[] | undefined): string[] => (tools ?? []).map((definition) => (definition as { function: { name: string } }).function.name)
    const screen = {} as never
    expect(names(toolsForRequest(screen, false, undefined, true).tools)).toEqual(expect.arrayContaining(['save_scrap', 'recall_scrap', 'show_card']))
    expect(names(toolsForRequest(screen, false, undefined, false).tools)).toContain('show_card')
    for (const planRun of [false, true]) {
      const offered = names(toolsForRequest(screen, planRun, undefined, false).tools)
      expect(offered).not.toContain('save_scrap')
      expect(offered).not.toContain('recall_scrap')
    }
    // Just talking: looking a fact up, and the scrap tools for an app with a scrapbook.
    expect(names(toolsForRequest(null, false, undefined, true).tools).sort()).toEqual(['look_through_saves', 'look_up', 'recall_scrap', 'save_scrap'])
    expect(names(toolsForRequest(null, false, undefined, false).tools)).toEqual(['look_up'])
  })

  it('offers a chat in the Hub cards, pictures and memory, and nothing that acts on a screen', () => {
    const names = (tools: unknown[] | undefined): string[] => (tools ?? []).map((definition) => (definition as { function: { name: string } }).function.name)
    expect(names(toolsForRequest(null, false, undefined, true, true, true).tools).sort()).toEqual(['look_through_saves', 'look_up', 'recall_conversation', 'recall_scrap', 'save_scrap', 'show_card', 'show_visual'])
    expect(names(toolsForRequest(null, false, undefined, false, false, true).tools).sort()).toEqual(['look_up', 'show_card', 'show_visual'])
  })

  it('offers bringing back a past conversation only to an app that can, and turns the call into its event', () => {
    const names = (tools: unknown[] | undefined): string[] => (tools ?? []).map((definition) => (definition as { function: { name: string } }).function.name)
    expect(names(toolsForRequest({} as never, false, undefined, true).tools)).not.toContain('recall_conversation')
    expect(names(toolsForRequest({} as never, false, undefined, true, true).tools)).toContain('recall_conversation')
    expect(names(toolsForRequest(null, false, undefined, true, true).tools).sort()).toEqual(['look_through_saves', 'look_up', 'recall_conversation', 'recall_scrap', 'save_scrap'])
    expect(names(toolsForRequest(null, false, undefined, false, true).tools)).toEqual(['look_up'])
    expect(toolCallToEvent('recall_conversation', JSON.stringify({ conversation_id: ' c-1 ' }))).toEqual({ type: 'recall-conversation', conversationId: 'c-1' })
    expect(toolCallToEvent('recall_conversation', JSON.stringify({}))).toBeNull()
  })

  it('keeps the tools defined but lets the last look only speak', () => {
    const speakOnly = toolsForRequest({} as never, false, SPEAK_ONLY, true)
    expect(speakOnly.tool_choice).toBe('none')
    expect(speakOnly.tools?.length).toBe(SCREEN_TOOLS.length)
  })

  it('lets a plan run take more steps than a normal answer', () => {
    const plain = new ToolCallCollector(() => {})
    const planRun = new ToolCallCollector(() => {}, PLAN_RUN_MAX_ACTIONS)
    for (const collector of [plain, planRun]) {
      collector.push(Array.from({ length: 30 }, (_, index) => ({ index, id: `call_${index}`, function: { name: 'press_keys', arguments: '{"keys":"enter"}' } })))
      collector.flush()
    }
    expect(plain.takeRoundCalls()).toHaveLength(12)
    expect(planRun.takeRoundCalls()).toHaveLength(30)
  })
})

describe('a steps card the model said nothing about', () => {
  const stepsCard = (card: Record<string, unknown>): ToolCallCollector => {
    const collector = new ToolCallCollector(() => {})
    collector.push([{ index: 0, id: 'a', function: { name: 'show_card', arguments: JSON.stringify({ kind: 'steps', title: 'Even palindromes', ...card }) } }])
    collector.flush()
    return collector
  }

  it('says its first steps, not just "Here\'s the solution"', () => {
    const collector = stepsCard({ steps: ['Read the first symbol and mark it with a blank.', 'Move right to the end to find the matching symbol.', 'Repeat until all symbols are checked.'] })
    expect(collector.silentAnswerLine()).toBe('Read the first symbol and mark it with a blank. Move right to the end to find the matching symbol.')
  })

  it('still says the answer when there is a short one', () => {
    expect(stepsCard({ steps: ['Add them.'], answer: '$x = 3$' }).silentAnswerLine()).toBe('The answer is x equals 3.')
  })

  it('falls back to the plain line when no step reads well aloud', () => {
    expect(stepsCard({ steps: ['$\\int_0^1 x e^x dx$', 'Use `parts`.'] }).silentAnswerLine()).toBe("Here's the solution.")
  })

  it('leaves out steps that are long or symbolic, and finishes each with a full stop', () => {
    expect(stepsGist(['x = {1, 2}', 'Check the first symbol', 'a'.repeat(200)])).toBe('Check the first symbol.')
    expect(stepsGist('not a list')).toBe('')
  })
})

describe('scrap tools', () => {
  it('parses save_scrap and recall_scrap tool calls cleanly', () => {
    expect(
      toolCallToEvent(
        'save_scrap',
        JSON.stringify({
          category: 'inspo',
          title: 'Warm paper hero layout',
          note: 'Scattered moodboard collage on cream background',
          keep_visual: true
        })
      )
    ).toEqual({
      type: 'save-scrap',
      category: 'inspo',
      title: 'Warm paper hero layout',
      note: 'Scattered moodboard collage on cream background',
      keepVisual: true
    })

    expect(
      toolCallToEvent('recall_scrap', JSON.stringify({ scrap_id: 'scrap-42', note: 'Your indigo jacket snap.' }))
    ).toEqual({
      type: 'recall-scrap',
      scrapId: 'scrap-42',
      note: 'Your indigo jacket snap.'
    })

    expect(toolCallToEvent('save_scrap', JSON.stringify({ category: 'idea' }))).toBeNull()
    expect(toolCallToEvent('recall_scrap', JSON.stringify({}))).toBeNull()
  })
})

describe('saving a scrap', () => {
  const save = (args: Record<string, unknown>) => toolCallToEvent('save_scrap', JSON.stringify(args))

  it('takes pen-mark tags out of the title and note, and closes the gap they leave', () => {
    expect(withoutMarks('the photo of the Bauhaus building [[circle 509,584,694,740|Dessau building]] for a post.')).toBe('the photo of the Bauhaus building for a post.')
    expect(withoutMarks('Look at it [[circle 1,2,3,4|here]], then read.')).toBe('Look at it, then read.')
    expect(withoutMarks('  plain words  ')).toBe('plain words')
    expect(withoutMarks('[[circle 1,2,3,4|only a mark]]')).toBe('')
  })

  it('never lets a tag into what is saved', () => {
    expect(save({ category: 'inspo', title: 'Dessau [[circle 1,2,3,4|x]] building', note: 'A great example [[arrow 1,2,3,4|y]] of modernism.', keep_visual: true })).toEqual({
      type: 'save-scrap',
      category: 'inspo',
      title: 'Dessau building',
      note: 'A great example of modernism.',
      keepVisual: true
    })
  })

  it('still saves from the note when the title was only a mark', () => {
    const event = save({ title: '[[circle 1,2,3,4|x]]', note: 'Call Priya about the invoice on Monday.' })
    expect(event).toMatchObject({ type: 'save-scrap', title: 'Call Priya about the invoice on Monday.' })
  })

  it('says what was saved, so a wrong pick is heard at once', () => {
    expect(savedLine(JSON.stringify({ title: 'Monkey Island Versions Comparison' }), false)).toBe('Saved: Monkey Island Versions Comparison.')
    expect(savedLine(JSON.stringify({ title: 'Monkey Island Versions Comparison' }), true)).toBe('Save kar liya: Monkey Island Versions Comparison.')
  })

  it('keeps what it says short, and falls back to the plain line without a usable title', () => {
    expect(savedLine(JSON.stringify({ title: 'x'.repeat(200) }), false).length).toBeLessThan(80)
    expect(savedLine(JSON.stringify({ title: '[[circle 1,2,3,4|x]]' }), false)).toBe('Saved it to your scrapbook.')
    expect(savedLine('not json', true)).toBe('Save kar liya.')
    expect(savedLine(null, false)).toBe('Saved it to your scrapbook.')
  })

  it('is what an answer that only saved says out loud', () => {
    const collector = new ToolCallCollector(() => {})
    collector.push([{ index: 0, id: 'c1', function: { name: 'save_scrap', arguments: JSON.stringify({ category: 'to-read', title: 'Ggml v1.0.0', note: 'n', keep_visual: true }) } }])
    collector.flush()
    expect(collector.silentAnswerLine()).toBe('Saved: Ggml v1.0.0.')
    expect(collector.silentAnswerLine(true)).toBe('Save kar liya: Ggml v1.0.0.')
  })
})

describe('walkthroughs: lighting a step instead of pressing it', () => {
  const names = (tools: unknown[] | undefined): string[] => (tools ?? []).map((definition) => (definition as { function: { name: string } }).function.name)
  const box = { top: 0.1, left: 0.2, bottom: 0.15, right: 0.3 }
  const onMap = (id: unknown) => (id === 12 ? box : null)

  it('lights a thing on the screen map at its measured box', () => {
    const event = toolCallToEvent('guide_step', JSON.stringify({ say: 'Open the File menu, top left', item: 12, label: 'File', step: 1, of: 4 }), onMap)
    expect(event).toEqual({ type: 'guide-step', goal: '', step: { label: 'File', box, measured: true, step: 1, of: 4 } })
  })

  it("falls back to the model's box, and never lights a step with neither box nor name", () => {
    const event = toolCallToEvent('guide_step', JSON.stringify({ say: 'Now Export', box: [500, 400, 540, 480], label: 'Export…', step: 2 }), onMap)
    expect(event?.type === 'guide-step' && event.step).toEqual({ label: 'Export…', box: { top: 0.5, left: 0.4, bottom: 0.54, right: 0.48 }, step: 2, of: null })
    // A number not on the map and no box: the line is said, nothing is lit.
    const unlit = toolCallToEvent('guide_step', JSON.stringify({ say: 'Type the site name', item: 99, label: 'Search', step: 3 }), onMap)
    expect(unlit?.type === 'guide-step' && unlit.step.box).toBeNull()
    expect(toolCallToEvent('guide_step', JSON.stringify({ say: 'Somewhere', step: 1 }), onMap)).toBeNull()
  })

  it('keeps step numbers sane and marks a step that cannot be taken back', () => {
    const event = toolCallToEvent('guide_step', JSON.stringify({ say: 'Press Publish', label: 'Publish', item: 12, step: 3, of: 2, caution: true }), onMap)
    // "of" below the step is the model miscounting: no estimate rather than "step 3 of 2".
    expect(event?.type === 'guide-step' && event.step).toMatchObject({ step: 3, of: null, caution: true })
    expect(toolCallToEvent('guide_done', JSON.stringify({ say: "That's it, it's on." }))).toEqual({ type: 'guide-done', say: "That's it, it's on." })
  })

  it('carries what comes next, to light before the next answer, but never past a step that cannot be taken back', () => {
    const next = toolCallToEvent('guide_step', JSON.stringify({ say: 'Open Insert', item: 12, label: 'Insert', step: 1, then: 'Table' }), onMap)
    expect(next?.type === 'guide-step' && next.step.then).toBe('Table')
    const risky = toolCallToEvent('guide_step', JSON.stringify({ say: 'Press Delete', item: 12, label: 'Delete', step: 2, caution: true, then: 'Empty Trash' }), onMap)
    expect(risky?.type === 'guide-step' && risky.step.then).toBeUndefined()
  })

  it('offers only the guide tools for the next step, and only doing tools to do the rest', () => {
    const screen = {} as never
    const next = toolsForRequest(screen, false, undefined, true, true, false, 'next')
    expect(names(next.tools).sort()).toEqual(['guide_done', 'guide_step'])
    expect(next.tool_choice).toBe('required')
    const handOver = names(toolsForRequest(screen, false, undefined, true, true, false, 'hand-over').tools)
    expect(handOver).toContain('click')
    expect(handOver).not.toContain('guide_step')
    expect(handOver).not.toContain('save_scrap')
    // An ordinary question can start one; a plan being done cannot.
    expect(names(toolsForRequest(screen, false, undefined, true).tools)).toContain('guide_step')
    expect(names(PLAN_RUN_TOOLS)).not.toContain('guide_step')
  })

  it("says the step's own line when the model said nothing, and the control's name without one", () => {
    const said = new ToolCallCollector(() => {})
    said.push([{ index: 0, id: 'a', function: { name: 'guide_step', arguments: JSON.stringify({ say: 'Open Settings, top right', label: 'Settings', step: 1 }) } }])
    said.flush()
    expect(said.silentAnswerLine()).toBe('Open Settings, top right')
    const unsaid = new ToolCallCollector(() => {})
    unsaid.push([{ index: 0, id: 'b', function: { name: 'guide_step', arguments: JSON.stringify({ label: 'Format', step: 2 }) } }])
    unsaid.flush()
    expect(unsaid.silentAnswerLine()).toBe('Next, Format.')
    expect(unsaid.doneSummary()).toBe('walked them through it on their screen')
  })
})
