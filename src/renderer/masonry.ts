/**
 * A pinboard: cards of every height in columns, each new card going under the shortest column, so there is no
 * empty space and the order still reads newest first. Used for the days in the history and for the Scrapbook.
 *
 * It keeps where each card sat, so when something is added or taken away the others stay put instead of
 * all moving to new columns; a change in the set of cards, or in the number of columns, lays it out afresh.
 */

export interface PinboardOptions {
  /** Where this board's layout is remembered between redraws ("all:Today"). */
  key: string
  /** The narrowest a column may be, in px: this decides how many fit. */
  minColumn: number
  /** The most columns. */
  maxColumns?: number
  /** Space between cards, in px. Keep equal to --gap in dashboard.css. */
  gap?: number
}

export interface Pinboard {
  destroy(): void
}

/** How many columns of at least `minColumn` fit in `width`, with `gap` between them. */
export function columnsFor(width: number, minColumn: number, gap: number, maxColumns = 4): number {
  if (!(width > 0)) return 1
  return Math.max(1, Math.min(maxColumns, Math.floor((width + gap) / (minColumn + gap))))
}

interface Remembered {
  columns: number
  place: Map<string, number>
}

const remembered = new Map<string, Remembered>()
let boards: Pinboard[] = []

/** Lets go of every board drawn so far (their observers), before the next draw. */
export function clearPinboards(): void {
  for (const board of boards) board.destroy()
  boards = []
}

const RESIZE_SETTLE_MS = 160
const IMAGE_WAIT_MS = 700

/**
 * Fills `board` (already in the page, so it can be measured) with `cards`, newest first, each carrying a
 * `data-id`. A card with `data-fresh` has just arrived and goes on top of the shortest column.
 */
export function pinboard(board: HTMLElement, cards: HTMLElement[], options: PinboardOptions): Pinboard {
  const gap = options.gap ?? 16
  let columns = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let destroyed = false

  const make = (count: number): HTMLElement[] => {
    const made = Array.from({ length: count }, () => {
      const column = document.createElement('div')
      column.className = 'masonry__col'
      return column
    })
    board.replaceChildren(...made)
    return made
  }

  const shortest = (made: HTMLElement[]): HTMLElement => made.reduce((best, column) => (column.offsetHeight < best.offsetHeight ? column : best))

  const layout = (count: number): void => {
    columns = count
    let made = make(count)
    const before = remembered.get(options.key)
    const known = before && before.columns === count ? before.place : null
    // Stay as it was only if every card that is not new was seen last time (a smaller set, or one more on top).
    const stays = known !== null && cards.every((card) => card.dataset['fresh'] !== undefined || known.has(card.dataset['id'] ?? ''))

    let kept = false
    if (stays && known) {
      const arrivals: HTMLElement[] = []
      for (const card of cards) {
        const column = known.get(card.dataset['id'] ?? '')
        if (column === undefined) arrivals.push(card)
        else made[column]!.append(card)
      }
      // The oldest of the new first, each on top of the shortest column, so the newest ends up highest.
      for (const card of arrivals.reverse()) shortest(made).prepend(card)
      // Keeping places must never leave a column empty beside a card that could fill it (a search down to one result).
      kept = !(cards.length >= count && made.some((column) => column.childElementCount === 0)) && !(cards.length < count && made.some((column, index) => column.childElementCount === 0 && index < cards.length))
    }
    if (!kept) {
      made = make(count)
      for (const card of cards) shortest(made).append(card)
    }

    const place = new Map<string, number>()
    made.forEach((column, index) => Array.from(column.children).forEach((card) => place.set((card as HTMLElement).dataset['id'] ?? '', index)))
    remembered.set(options.key, { columns: count, place })
  }

  const start = async (): Promise<void> => {
    // A picture's height is known only once it is decoded; wait for them (briefly) so the cards are measured true.
    const pictures = cards.flatMap((card) => Array.from(card.querySelectorAll('img')))
    if (pictures.length > 0) {
      await Promise.race([Promise.all(pictures.map((picture) => picture.decode().catch(() => undefined))), new Promise((resolve) => setTimeout(resolve, IMAGE_WAIT_MS))])
    }
    if (destroyed || !board.isConnected) return
    const maxCols = Math.min(options.maxColumns ?? 4, Math.max(1, cards.length))
    layout(columnsFor(board.clientWidth, options.minColumn, gap, maxCols))
    board.dataset['ready'] = 'true'
  }

  const watcher = new ResizeObserver(() => {
    if (timer) clearTimeout(timer)
    // The column count is only looked at once the width has stopped moving (a sidebar sliding, a window being dragged).
    timer = setTimeout(() => {
      if (destroyed || columns === 0) return
      const maxCols = Math.min(options.maxColumns ?? 4, Math.max(1, cards.length))
      const next = columnsFor(board.clientWidth, options.minColumn, gap, maxCols)
      if (next !== columns) layout(next)
    }, RESIZE_SETTLE_MS)
  })
  watcher.observe(board)
  void start()

  const handle: Pinboard = {
    destroy() {
      destroyed = true
      if (timer) clearTimeout(timer)
      watcher.disconnect()
    }
  }
  boards.push(handle)
  return handle
}
