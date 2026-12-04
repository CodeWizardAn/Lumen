import { describe, expect, it } from 'vitest'
import { MathDollarFilter } from './typedText'

/** What's spoken for an answer streamed in these chunks. */
function spoken(...chunks: string[]): string {
  const filter = new MathDollarFilter()
  return chunks.map((chunk) => filter.push(chunk)).join('') + filter.flush()
}

describe('MathDollarFilter', () => {
  it('drops the $ around math', () => {
    expect(spoken('so $x^2$ is four')).toBe('so x^2 is four')
    expect(spoken('use $\\frac{a}{b}$ here')).toBe('use \\frac{a}{b} here')
  })

  it('keeps money', () => {
    expect(spoken('it costs $20 today')).toBe('it costs $20 today')
    expect(spoken('$5 each')).toBe('$5 each')
  })

  it('decides a $ split across chunks by what comes next', () => {
    expect(spoken('so $', 'x$ is it')).toBe('so x is it')
    expect(spoken('costs $', '20')).toBe('costs $20')
  })

  it('keeps a lone $ at the very end', () => {
    expect(spoken('the sign is $')).toBe('the sign is $')
  })
})
