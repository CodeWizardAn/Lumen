import { describe, expect, it } from 'vitest'
import { withoutEchoedPrompt } from './promptEcho'

const PROMPT = "Hi, I'll ask Wiser to send the report by Friday. Haan, main kal tak bhej dunga, thanks!"

describe('withoutEchoedPrompt', () => {
  it('drops a phrase that is only the prompt written back', () => {
    expect(withoutEchoedPrompt("Hi, I'll ask Wiser to send the report by Friday.", PROMPT)).toBe('')
    expect(withoutEchoedPrompt('Haan, main kal tak bhej dunga, thanks!', PROMPT)).toBe('')
    expect(withoutEchoedPrompt("Hi, I’ll ask Wiser to send the report by Friday. Haan, main kal tak bhej dunga, thanks!", PROMPT)).toBe('')
    expect(withoutEchoedPrompt('Integral, derivative, Python.', 'Isko solve karke answer batao. Two Sum code likh do, LeetCode pe Submit dabao. Integral, derivative, matrix, Python.')).toBe('')
    expect(withoutEchoedPrompt('Integral, derivative, matrix, Python.', 'Isko solve karke answer batao. Two Sum code likh do, LeetCode pe Submit dabao. Integral, derivative, matrix, Python.')).toBe('')
  })

  it('keeps what was really said after an echo, in any case and punctuation', () => {
    expect(withoutEchoedPrompt("hi i'll ask wiser to send the report by friday Remind me to send the budget deck to Priya.", PROMPT)).toBe(
      'Remind me to send the budget deck to Priya.'
    )
  })

  it('leaves real speech alone, even when it mentions the same things', () => {
    expect(withoutEchoedPrompt('Remind me to send the budget deck to Priya by Friday.', PROMPT)).toBe('Remind me to send the budget deck to Priya by Friday.')
    expect(withoutEchoedPrompt('I will send the report by Friday, as I said.', PROMPT)).toBe('I will send the report by Friday, as I said.')
    expect(withoutEchoedPrompt('Thanks!', PROMPT)).toBe('Thanks!')
    expect(withoutEchoedPrompt('Then, Hi, I’ll ask Wiser to send the report by Friday.', PROMPT)).toBe('Then, Hi, I’ll ask Wiser to send the report by Friday.')
  })

  it('handles nothing at all', () => {
    expect(withoutEchoedPrompt('', PROMPT)).toBe('')
  })
})

describe('withoutEchoedPrompt in other scripts', () => {
  const HINDI_AND_TAMIL = 'नमस्ते, मैं कल तक रिपोर्ट भेज दूँगा, धन्यवाद। வணக்கம், வெள்ளிக்கிழமைக்குள் அறிக்கையை அனுப்புகிறேன், நன்றி.'

  it('splits a prompt at the Devanagari full stop, so one sentence written back is caught', () => {
    expect(withoutEchoedPrompt('नमस्ते, मैं कल तक रिपोर्ट भेज दूँगा, धन्यवाद।', HINDI_AND_TAMIL)).toBe('')
    expect(withoutEchoedPrompt('नमस्ते मैं कल तक रिपोर्ट भेज दूँगा धन्यवाद। मुझे बजट भी भेजना है', HINDI_AND_TAMIL)).toBe('मुझे बजट भी भेजना है')
  })

  it('leaves speech that merely starts the same way', () => {
    expect(withoutEchoedPrompt('नमस्ते आप कैसे हैं', HINDI_AND_TAMIL)).toBe('नमस्ते आप कैसे हैं')
  })
})

