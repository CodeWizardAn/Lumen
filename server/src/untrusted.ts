/**
 * Text from outside the user (an open file, terminal output, the words in a window) goes to the model inside a
 * marked block, so where it starts and ends is plain and it reads as information, never as an instruction. The
 * rule that says so is in the system rules (conversation.ts); the block keeps a page or file from passing its own
 * text off as part of the conversation, and a tag inside it cannot close the block early.
 */
export const UNTRUSTED_TAG = 'untrusted_data'

const OUR_TAGS = new RegExp(`<(/?)${UNTRUSTED_TAG}`, 'gi')

/** `content` between the block's tags; `source` says what it is ("the open file app.ts"). */
export function markUntrusted(content: string, source: string): string {
  const safeSource = source.replace(/["<>\n\r]/g, ' ').slice(0, 120)
  return `<${UNTRUSTED_TAG} source="${safeSource}">\n${content.replace(OUR_TAGS, `<\\$1${UNTRUSTED_TAG}`)}\n</${UNTRUSTED_TAG}>`
}
