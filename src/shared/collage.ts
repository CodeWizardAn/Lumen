import type { ScrapItem } from './scraps'

export interface CollageLook {
  kind: string
  wide: boolean
  tilt: number
  tape: 'none' | 'top' | 'corner' | 'left' | 'right'
  tapeTilt: number
}

export function collageLook(scrap: ScrapItem): CollageLook {
  const isQuote = scrap.category === 'quote' || Boolean(scrap.said && scrap.said !== scrap.note)
  const hasImage = Boolean(scrap.imageDataUrl)
  return {
    kind: isQuote ? 'quote' : 'note',
    wide: hasImage || (scrap.title?.length ?? 0) > 40,
    tilt: 0,
    tape: 'none',
    tapeTilt: 0
  }
}
