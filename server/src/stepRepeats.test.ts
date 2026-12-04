import { describe, expect, it } from 'vitest'
import { MAX_ROUNDS_THAT_CHANGE_NOTHING, StepRepeats, unchangedScreenNote } from './screenTools'

const code = JSON.stringify({ code: 'class Solution {}' })
const screen = '#1 control button "Submit" at 90%,10%\n#2 field textbox "Solution.java" at 50%,50%'

describe('a step repeated on the same screen', () => {
  it('is a repeat the second time, written the same however its arguments are spaced', () => {
    const steps = new StepRepeats()
    expect(steps.isRepeat('write_code', code, screen)).toBe(false)
    expect(steps.isRepeat('write_code', JSON.stringify(JSON.parse(code), null, 2), screen)).toBe(true)
  })

  it('is a new step once the screen has changed (scrolling again, Next on the next page, #12 on a new map)', () => {
    const steps = new StepRepeats()
    expect(steps.isRepeat('scroll', '{"direction":"down"}', screen)).toBe(false)
    expect(steps.isRepeat('scroll', '{"direction":"down"}', `${screen}\n#3 text "Row 40" at 20%,90%`)).toBe(false)
  })

  it('counts the same code written into the editor twice as a repeat even after the screen changed: it replaces it all', () => {
    const steps = new StepRepeats()
    expect(steps.isRepeat('write_code', code, screen)).toBe(false)
    expect(steps.isRepeat('write_code', code, `${screen}\n#3 text "class Solution {}" at 50%,40%`)).toBe(true)
  })

  it('never counts looking again, steps that change nothing on screen, or anything when there is no map to tell', () => {
    const steps = new StepRepeats()
    for (let time = 0; time < 2; time += 1) {
      expect(steps.isRepeat('look_again', '{}', screen)).toBe(false)
      expect(steps.isRepeat('show_card', '{"kind":"notes"}', screen)).toBe(false)
      expect(steps.isRepeat('click', '{"item":1,"label":"Submit"}', null)).toBe(false)
    }
  })
})

describe('steps that change nothing', () => {
  it('says so, and after the second round in a row, says to stop and tell them what is in the way', () => {
    expect(unchangedScreenNote(1)).toMatch(/changed nothing/)
    expect(unchangedScreenNote(1)).not.toMatch(/Stop/)
    expect(unchangedScreenNote(MAX_ROUNDS_THAT_CHANGE_NOTHING - 1)).toMatch(/Stop acting/)
  })
})
