/**
 * Whisper sometimes writes its own priming prompt back when a phrase holds little speech (a breath, a click, a first
 * word cut off): a dictation then types "Hi, I'll ask Wiser to send the report by Friday." that nobody said. The
 * prompt's sentences are stripped from the start of what came back, in any case and punctuation; what is left is what
 * was said (nothing, when the whole phrase was the echo).
 */
export function withoutEchoedPrompt(text: string, prompt: string): string {
  const key = (token: string): string =>
    token
      .toLowerCase()
      .replace(/[‘’]/g, "'")
      .replace(/[^\p{L}\p{N}']/gu, '')
  const tokens = text.split(/\s+/).filter(Boolean)
  // Short bits of a prompt ("thanks!") are ordinary speech, so only sentences of three words or more count as an echo.
  const sentences = prompt
    .split(/(?<=[.!?।۔؟])\s+/)
    .map((sentence) => sentence.split(/\s+/).map(key).filter(Boolean))
    .filter((words) => words.length >= 3)
  let start = 0
  let found = true
  while (found && start < tokens.length) {
    found = false
    for (const words of sentences) {
      if (start + words.length <= tokens.length && words.every((word, index) => key(tokens[start + index] ?? '') === word)) {
        start += words.length
        found = true
        break
      }
    }
  }
  const remaining = tokens.slice(start)
  if (remaining.length >= 2) {
    const remainingKeys = remaining.map(key).filter(Boolean)
    for (const words of sentences) {
      const wordsSet = new Set(words)
      if (remainingKeys.length >= 2 && remainingKeys.every((token) => wordsSet.has(token))) {
        return ''
      }
    }
  }
  return remaining.join(' ')
}
