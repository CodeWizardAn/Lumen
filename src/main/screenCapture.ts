import { desktopCapturer, nativeImage, screen, type NativeImage } from 'electron'
import type { Box } from './circleToAsk'
import { drawOutline, outlineThickness, ringInCrop } from './ringOutline'

/**
 * The whole-screen image: small enough to upload quickly on a slow connection;
 * Gemini Flash-Lite still reads large UI text at this size.
 */
const MAX_LONG_EDGE_PX = 1280
/**
 * The close-up around the cursor, in screen points: about one panel of an app,
 * captured at the display's full sharpness so small text (code, chat) is readable.
 */
const CLOSE_UP_SIZE_POINTS = { width: 640, height: 400 }
/** WebP, about half the size of JPEG for the same sharpness; the close-up keeps more detail for small text. */
const QUALITY = { full: { webp: 0.75, jpeg: 70 }, closeUp: { webp: 0.8, jpeg: 80 } }
/** A crop of what they circled keeps the display's sharpness, but a huge one is shrunk to this on its longest side. */
const MAX_CIRCLED_CROP_LONG_EDGE_PX = 1600

export interface ScreenUnderCursorCapture {
  /** Which display this is: screen marks for it are drawn on that display's overlay. */
  displayId: number
  /** The display at its full sharpness, in memory only: what they circle after the key press is cut from this (see cropCapture). */
  source: NativeImage
  full: { image: NativeImage; widthPx: number; heightPx: number }
  /** `region` is where the close-up sits in the full image, as fractions 0..1. */
  closeUp: { image: NativeImage; region: { left: number; top: number; right: number; bottom: number } }
  captureDurationMs: number
}

export interface EncodedScreenshot {
  bytes: Buffer
  mediaType: 'image/webp' | 'image/jpeg'
}

/**
 * Screenshots only the display the cursor is on (or `targetDisplayId`, when they circled something on
 * another one), in memory: the whole display downscaled, plus a full-sharpness close-up around the
 * cursor. Nothing is written to disk. On macOS this needs Screen Recording permission; without it
 * the image contains only the wallpaper.
 */
export async function captureScreenUnderCursor(targetDisplayId?: number): Promise<ScreenUnderCursorCapture> {
  const startedAt = performance.now()
  const allDisplays = screen.getAllDisplays()
  const cursorPoint = screen.getCursorScreenPoint()
  const capturedDisplay = allDisplays.find((display) => display.id === targetDisplayId) ?? screen.getDisplayNearestPoint(cursorPoint)
  const { bounds, scaleFactor } = capturedDisplay

  const nativeSize = { width: Math.round(bounds.width * scaleFactor), height: Math.round(bounds.height * scaleFactor) }
  const screenSources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: nativeSize })
  // display_id can be empty on some platforms; fall back to matching by display order.
  const capturedDisplayIndex = allDisplays.findIndex((display) => display.id === capturedDisplay.id)
  const capturedScreenSource =
    screenSources.find((source) => source.display_id === String(capturedDisplay.id)) ?? screenSources[capturedDisplayIndex]
  if (!capturedScreenSource) throw new Error(`No screen source found for display ${capturedDisplay.id}`)
  const nativeImage = capturedScreenSource.thumbnail
  const capturedSize = nativeImage.getSize()

  const downscale = Math.min(1, MAX_LONG_EDGE_PX / Math.max(capturedSize.width, capturedSize.height))
  const fullImage = nativeImage.resize({ width: Math.round(capturedSize.width * downscale), quality: 'good' })
  const fullSize = fullImage.getSize()

  // Close-up centered on the cursor, shifted inward at the screen's edges.
  const pixelsPerPoint = capturedSize.width / bounds.width
  const closeUpWidth = Math.min(capturedSize.width, Math.round(CLOSE_UP_SIZE_POINTS.width * pixelsPerPoint))
  const closeUpHeight = Math.min(capturedSize.height, Math.round(CLOSE_UP_SIZE_POINTS.height * pixelsPerPoint))
  const cursorX = (cursorPoint.x - bounds.x) * pixelsPerPoint
  const cursorY = (cursorPoint.y - bounds.y) * pixelsPerPoint
  const closeUpX = Math.round(Math.min(Math.max(0, cursorX - closeUpWidth / 2), capturedSize.width - closeUpWidth))
  const closeUpY = Math.round(Math.min(Math.max(0, cursorY - closeUpHeight / 2), capturedSize.height - closeUpHeight))
  const closeUpImage = nativeImage.crop({ x: closeUpX, y: closeUpY, width: closeUpWidth, height: closeUpHeight })

  return {
    displayId: capturedDisplay.id,
    source: nativeImage,
    full: { image: fullImage, widthPx: fullSize.width, heightPx: fullSize.height },
    closeUp: {
      image: closeUpImage,
      region: {
        left: closeUpX / capturedSize.width,
        top: closeUpY / capturedSize.height,
        right: (closeUpX + closeUpWidth) / capturedSize.width,
        bottom: (closeUpY + closeUpHeight) / capturedSize.height
      }
    },
    captureDurationMs: Math.round(performance.now() - startedAt)
  }
}

/** A sharp crop of part of the captured display (`region`: fractions 0..1), shrunk only if it's huge. */
export function cropCapture(capture: ScreenUnderCursorCapture, region: { left: number; top: number; right: number; bottom: number }): NativeImage {
  const { width, height } = capture.source.getSize()
  const x = Math.max(0, Math.min(width - 1, Math.round(region.left * width)))
  const y = Math.max(0, Math.min(height - 1, Math.round(region.top * height)))
  const cropped = capture.source.crop({ x, y, width: Math.max(1, Math.min(width - x, Math.round((region.right - region.left) * width))), height: Math.max(1, Math.min(height - y, Math.round((region.bottom - region.top) * height))) })
  const size = cropped.getSize()
  const downscale = Math.min(1, MAX_CIRCLED_CROP_LONG_EDGE_PX / Math.max(size.width, size.height))
  return downscale < 1 ? cropped.resize({ width: Math.round(size.width * downscale), quality: 'good' }) : cropped
}

/**
 * The crop with the pen ring drawn on it, for the model only (see ringOutline.ts); the crop kept in a saved note stays
 * clean. If anything goes wrong the plain crop is returned: a question never waits on a decoration.
 */
export function withRingOutline(crop: NativeImage, ring: Box, region: Box): NativeImage {
  try {
    const { width, height } = crop.getSize()
    const rect = ringInCrop(ring, region, width, height)
    if (!rect) return crop
    const bitmap = Buffer.from(crop.toBitmap())
    if (bitmap.length !== width * height * 4) return crop
    drawOutline(bitmap, width, height, rect, outlineThickness(width, height))
    return nativeImage.createFromBitmap(bitmap, { width, height })
  } catch {
    return crop
  }
}

/** WebP when `encodeWebp` manages it, else JPEG. */
export async function encodeScreenshot(
  image: NativeImage,
  part: 'full' | 'closeUp',
  encodeWebp: (image: NativeImage, quality: number) => Promise<Buffer | null>
): Promise<EncodedScreenshot> {
  const webpBytes = await encodeWebp(image, QUALITY[part].webp)
  if (webpBytes) return { bytes: webpBytes, mediaType: 'image/webp' }
  return { bytes: image.toJPEG(QUALITY[part].jpeg), mediaType: 'image/jpeg' }
}
