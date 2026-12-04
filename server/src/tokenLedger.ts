import { DurableObject } from 'cloudflare:workers'
import type { TokenCount } from './tokenUsage'

/**
 * One UTC day's model tokens (src/tokenUsage.ts), as "purpose|model" → how many uses (questions, pictures, topic
 * checks, dictations), model calls and tokens. Nothing about who asked or what: only counts, for working out prices.
 */

export interface TokenTally extends TokenCount {
  uses: number
}

export class TokenLedger extends DurableObject {
  async add(key: string, tokens: TokenCount, uses: number): Promise<void> {
    const tally = (await this.ctx.storage.get<TokenTally>(key)) ?? { uses: 0, calls: 0, input: 0, cachedInput: 0, output: 0 }
    await this.ctx.storage.put(key, {
      uses: tally.uses + uses,
      calls: tally.calls + tokens.calls,
      input: tally.input + tokens.input,
      cachedInput: tally.cachedInput + tokens.cachedInput,
      output: tally.output + tokens.output
    })
  }

  async tallies(): Promise<Record<string, TokenTally>> {
    return Object.fromEntries(await this.ctx.storage.list<TokenTally>())
  }
}
