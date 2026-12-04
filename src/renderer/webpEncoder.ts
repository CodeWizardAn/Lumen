import type { ImageEncodeRequest } from '../shared/ipc'

/**
 * Screenshots as WebP: about half the size of JPEG at the same text sharpness
 * (measured on real 2560x1356 screens: 150–200 KB → 70–95 KB), so they reach
 * the server sooner on a slow upload. Electron's main process can't encode
 * WebP, so it hands the pixels to this window.
 */
export async function encodeWebp({ width, height, bgraPixels, quality }: ImageEncodeRequest): Promise<ArrayBuffer | null> {
  const rgbaPixels = new Uint8ClampedArray(bgraPixels.length)
  for (let offset = 0; offset < bgraPixels.length; offset += 4) {
    rgbaPixels[offset] = bgraPixels[offset + 2]!
    rgbaPixels[offset + 1] = bgraPixels[offset + 1]!
    rgbaPixels[offset + 2] = bgraPixels[offset]!
    // Screens are opaque.
    rgbaPixels[offset + 3] = 255
  }
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d')
  if (!context) return null
  context.putImageData(new ImageData(rgbaPixels, width, height), 0, 0)
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality })
  // Chromium quietly falls back to PNG if it can't encode the type.
  return blob.type === 'image/webp' ? blob.arrayBuffer() : null
}
