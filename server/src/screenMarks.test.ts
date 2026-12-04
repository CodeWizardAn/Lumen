import { describe, expect, it } from 'vitest'
import { ScreenMarkExtractor } from './screenMarks'

/** What the voice says for an answer streamed in these chunks. */
function spoken(...chunks: string[]): string {
  const extractor = new ScreenMarkExtractor(() => {})
  return chunks.map((chunk) => extractor.push(chunk)).join('') + extractor.flush()
}

describe('ScreenMarkExtractor', () => {
  it('never speaks a card the model wrote as text, however long', () => {
    const card = `[[show_card|{kind: "steps", title: "Current", steps: [${'"a step", '.repeat(40)}], answer: "3 A"}]]`
    expect(spoken('Current 3 amperes hoga. ', card.slice(0, 200), card.slice(200), ' Bas itna.')).toBe('Current 3 amperes hoga. Bas itna.')
  })

  it('drops a written tool call that never closes', () => {
    expect(spoken('Done. ', '[[click|{"box": [1, 2, 3, 4]')).toBe('Done.')
  })

  it('still speaks text with ordinary brackets', () => {
    expect(spoken('Use a[i] and [[ nothing here ]] then.')).toContain('Use a[i]')
  })

  describe('a name left inside the tag', () => {
    it('is said, so the sentence has no hole in it', () => {
      expect(spoken("It's about [[circle 148,126,172,311|The Halden Canal]], which [[underline 239,126,259,516|links the valley to the port]]. It was dug by hand.")).toBe(
        "It's about The Halden Canal, which links the valley to the port. It was dug by hand."
      )
    })

    it('is said when the tag arrives in a chunk of its own', () => {
      expect(spoken("It'", 's about', ' [[circle 148,126,172,311|The Halden Canal]]', ', which links the valley.')).toBe("It's about The Halden Canal, which links the valley.")
    })

    it('is said in Hinglish too', () => {
      expect(spoken('Is page ka main point ye hai ki [[underline 239,123,278,576|nahar valley ke khet ko port se jodti hai]], jise haath se khoda gaya.')).toBe(
        'Is page ka main point ye hai ki nahar valley ke khet ko port se jodti hai, jise haath se khoda gaya.'
      )
    })

    it('is said when a whole clause went into the circle, even after a complete word, and the circle goes up bare', () => {
      const labels: string[] = []
      const extractor = new ScreenMarkExtractor((mark) => labels.push(mark.label))
      const said =
        extractor.push('Yeh page ke bare mein hai, [[circle 148,126,172,311|jo upper valley ke grain farms ko Marrow se jodta hai]]. ') +
        extractor.push('Isko [[circle 300,126,330,400|haath se khoda gaya tha]].') +
        extractor.flush()
      expect(said).toBe('Yeh page ke bare mein hai, jo upper valley ke grain farms ko Marrow se jodta hai. Isko haath se khoda gaya tha.')
      expect(labels).toEqual(['', ''])
    })

    it('keeps a short name on its circle when the sentence goes on after it', () => {
      const labels: string[] = []
      const extractor = new ScreenMarkExtractor((mark) => labels.push(mark.label))
      expect(extractor.push('Yeh page [[circle 148,126,172,311|The Halden Canal]] ke baare mein hai.') + extractor.flush()).toBe('Yeh page ke baare mein hai.')
      expect(labels).toEqual(['The Halden Canal'])
    })

    it('is not said twice when the sentence already names it', () => {
      expect(spoken('Upar right mein Sign in [[circle 30,880,62,960|Sign in]] dabao.')).toBe('Upar right mein Sign in dabao.')
      expect(spoken('Look at Q15 [[circle 30,80,62,160|Q15]] first.')).toBe('Look at Q15 first.')
    })

    it('is left alone for notes and arrows, which are written beside the thing, not said', () => {
      expect(spoken('The answer is [[note 30,80,62,160|x = 5]].')).toBe('The answer is.')
      expect(spoken('Look at the [[arrow 30,80,62,160|apply here]].')).toBe('Look at the.')
    })

    it('draws the mark after the name, where the voice reaches it', () => {
      const marks: number[] = []
      const extractor = new ScreenMarkExtractor((mark) => marks.push(mark.spokenCharsBefore))
      const said = extractor.push("It's about [[circle 148,126,172,311|The Halden Canal]], which links.") + extractor.flush()
      expect(said).toBe("It's about The Halden Canal, which links.")
      expect(marks).toEqual(["It's about The Halden Canal".length])
    })
  })
})

describe('pointing at a part of the 3D model on the card', () => {
  it('cuts the tag out of what is said and points at that part when the voice reaches it', () => {
    const parts: Array<{ part: number; label: string; spokenCharsBefore: number }> = []
    const extractor = new ScreenMarkExtractor(() => {}, () => null, { count: 6, onPart: (part) => parts.push(part) })
    const spoken = extractor.push('The spark plug [[part 5]] fires the fuel, and the pis') + extractor.push('ton [[part 2|Piston]] moves.') + extractor.flush()
    expect(spoken).toBe('The spark plug fires the fuel, and the piston moves.')
    expect(parts).toEqual([
      { part: 4, label: '', spokenCharsBefore: 'The spark plug '.length },
      { part: 1, label: 'Piston', spokenCharsBefore: 'The spark plug fires the fuel, and the piston '.length }
    ])
  })

  it('says the name a part tag stands in for, and never draws a part on the screen', () => {
    const marks: unknown[] = []
    const parts: number[] = []
    const extractor = new ScreenMarkExtractor((mark) => marks.push(mark), () => null, { count: 3, onPart: ({ part }) => parts.push(part) })
    expect(extractor.push('This is the [[part 1|crankshaft]], which turns.') + extractor.flush()).toBe('This is the crankshaft, which turns.')
    expect(parts).toEqual([0])
    expect(marks).toEqual([])
  })

  it('drops a part that is not on the model, and every part tag when no model is on the card', () => {
    const parts: number[] = []
    const withModel = new ScreenMarkExtractor(() => {}, () => null, { count: 3, onPart: ({ part }) => parts.push(part) })
    expect(withModel.push('Here [[part 9]] and here [[part 0]].') + withModel.flush()).toBe('Here and here.')
    expect(parts).toEqual([])
    const withoutModel = new ScreenMarkExtractor(() => {})
    expect(withoutModel.push('The piston [[part 2]] moves.') + withoutModel.flush()).toBe('The piston moves.')
  })
})
