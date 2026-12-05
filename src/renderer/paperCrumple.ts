/**
 * 3D PaperCrumple deletion effect for Scrapbook pages and notes.
 * Renders a subdivided paper mesh textured with the scrap's content and
 * animates multi-fold vertex crumpling via Three.js before removal.
 */
import * as THREE from 'three'

export interface PaperCrumpleOptions {
  title?: string
  note?: string
  category?: string
  imageDataUrl?: string
  crumpleAmount?: number
  crumpleDuration?: number
  foldCount?: number
  foldSharpness?: number
  wrinkleDepth?: number
  creaseStrength?: number
  paperColor?: string
  paperTexture?: number
}

interface FoldPlane {
  nx: number
  ny: number
  offset: number
  sign: number
  angle: number
}

const DEFAULTS = {
  crumpleAmount: 0.85,
  crumpleDuration: 0.55,
  foldCount: 6,
  foldSharpness: 0.6,
  wrinkleDepth: 0.65,
  creaseStrength: 0.18,
  paperColor: '#f4f0e8',
  paperTexture: 0.08
} as const

/** Draws the scrap's paper surface, subtle grain, optional screenshot, and note text onto a 2D canvas. */
async function buildPaperCanvas(
  opts: PaperCrumpleOptions,
  width: number,
  height: number
): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas')
  const cw = Math.max(320, Math.min(640, Math.round(width * 2)))
  const ch = Math.max(360, Math.min(760, Math.round(height * 2)))
  canvas.width = cw
  canvas.height = ch

  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas

  const paperColor = opts.paperColor ?? DEFAULTS.paperColor
  const grain = opts.paperTexture ?? DEFAULTS.paperTexture

  ctx.fillStyle = paperColor
  ctx.fillRect(0, 0, cw, ch)

  // Subtle paper fiber noise
  const step = 4
  for (let y = 0; y < ch; y += step) {
    for (let x = 0; x < cw; x += step) {
      const n = (Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1
      const alpha = Math.abs(n) * grain
      ctx.fillStyle = n > 0 ? `rgba(255,255,255,${alpha.toFixed(3)})` : `rgba(80,65,45,${alpha.toFixed(3)})`
      ctx.fillRect(x, y, step, step)
    }
  }

  // Subtle paper border
  ctx.strokeStyle = 'rgba(40, 32, 22, 0.12)'
  ctx.lineWidth = 2
  ctx.strokeRect(1, 1, cw - 2, ch - 2)

  let cursorY = 26
  const pad = 24

  if (opts.category) {
    ctx.fillStyle = 'rgba(60, 52, 42, 0.68)'
    ctx.font = '600 13px system-ui, -apple-system, sans-serif'
    ctx.fillText(opts.category.toUpperCase(), pad, cursorY)
    cursorY += 22
  }

  if (opts.imageDataUrl) {
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image()
        image.onload = () => resolve(image)
        image.onerror = () => reject(new Error('Failed to load image'))
        image.src = opts.imageDataUrl!
      })
      const maxW = cw - pad * 2
      const maxH = Math.round(ch * 0.52)
      const scale = Math.min(maxW / Math.max(1, img.width), maxH / Math.max(1, img.height))
      const drawW = img.width * scale
      const drawH = img.height * scale
      ctx.drawImage(img, pad + (maxW - drawW) / 2, cursorY, drawW, drawH)
      cursorY += drawH + 18
    } catch {
      // Ignore image decode failures and fall back to text rendering.
    }
  }

  if (opts.title) {
    ctx.fillStyle = '#1e1a15'
    ctx.font = '700 20px system-ui, -apple-system, sans-serif'
    cursorY = drawWrappedText(ctx, opts.title, pad, cursorY + 4, cw - pad * 2, 26, 3) + 10
  }

  if (opts.note) {
    ctx.fillStyle = '#474036'
    ctx.font = '400 15px system-ui, -apple-system, sans-serif'
    drawWrappedText(ctx, opts.note, pad, cursorY, cw - pad * 2, 21, 8)
  }

  return canvas
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number
): number {
  const words = text.trim().split(/\s+/)
  let line = ''
  let lines = 0
  let curY = y

  for (const word of words) {
    const test = line ? `${line} ${word}` : word
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, curY)
      curY += lineHeight
      lines++
      line = word
      if (lines >= maxLines) break
    } else {
      line = test
    }
  }
  if (line && lines < maxLines) {
    ctx.fillText(line, x, curY)
    curY += lineHeight
  }
  return curY
}

function generateFolds(foldCount: number): FoldPlane[] {
  const folds: FoldPlane[] = []
  for (let i = 0; i < foldCount; i++) {
    const theta = (i / Math.max(1, foldCount)) * Math.PI + (Math.random() - 0.5) * 0.65
    folds.push({
      nx: Math.cos(theta),
      ny: Math.sin(theta),
      offset: (Math.random() - 0.5) * 0.45,
      sign: i % 2 === 0 ? 1 : -1,
      angle: 0.6 + Math.random() * 0.7
    })
  }
  return folds
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3)
}

function easeInQuad(t: number): number {
  return t * t
}

/**
 * Plays a 3D paper-crumple animation over the given DOM card element (or centered fallback)
 * and resolves when the card has crumpled away.
 */
export async function playPaperCrumple(
  targetEl: HTMLElement | null,
  options: PaperCrumpleOptions = {}
): Promise<void> {
  const rect = targetEl?.getBoundingClientRect()
  const cardW = rect && rect.width > 40 ? rect.width : 320
  const cardH = rect && rect.height > 40 ? rect.height : 400

  const crumpleAmount = options.crumpleAmount ?? DEFAULTS.crumpleAmount
  const crumpleDurationMs = (options.crumpleDuration ?? DEFAULTS.crumpleDuration) * 1000
  const vanishDurationMs = 240
  const foldCount = options.foldCount ?? DEFAULTS.foldCount
  const foldSharpness = options.foldSharpness ?? DEFAULTS.foldSharpness
  const wrinkleDepth = options.wrinkleDepth ?? DEFAULTS.wrinkleDepth
  const creaseStrength = options.creaseStrength ?? DEFAULTS.creaseStrength

  // Hide the underlying DOM card while the 3D paper mesh takes its place.
  if (targetEl) {
    targetEl.style.transition = 'opacity 90ms ease'
    targetEl.style.opacity = '0'
    targetEl.style.pointerEvents = 'none'
  }

  const padding = 90
  const overlay = document.createElement('div')
  overlay.className = 'paper-crumple-overlay'
  const left = rect ? rect.left - padding : (window.innerWidth - cardW) / 2 - padding
  const top = rect ? rect.top - padding : (window.innerHeight - cardH) / 2 - padding
  overlay.style.left = `${Math.round(left)}px`
  overlay.style.top = `${Math.round(top)}px`
  overlay.style.width = `${Math.round(cardW + padding * 2)}px`
  overlay.style.height = `${Math.round(cardH + padding * 2)}px`
  document.body.append(overlay)

  const textureCanvas = await buildPaperCanvas(options, cardW, cardH)

  let renderer: THREE.WebGLRenderer | null = null
  try {
    renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true })
  } catch {
    renderer = null
  }

  if (!renderer) {
    // Graceful CSS fallback when WebGL is unavailable.
    overlay.style.display = 'grid'
    overlay.style.placeItems = 'center'
    textureCanvas.style.width = `${cardW}px`
    textureCanvas.style.height = `${cardH}px`
    textureCanvas.style.borderRadius = '14px'
    textureCanvas.style.transition = `transform ${crumpleDurationMs + vanishDurationMs}ms cubic-bezier(0.22, 1, 0.36, 1), opacity ${vanishDurationMs}ms ease ${crumpleDurationMs}ms`
    overlay.append(textureCanvas)
    requestAnimationFrame(() => {
      textureCanvas.style.transform = 'scale(0.18) rotate(-18deg)'
      textureCanvas.style.opacity = '0'
    })
    await new Promise<void>((resolve) => setTimeout(resolve, crumpleDurationMs + vanishDurationMs + 30))
    overlay.remove()
    return
  }

  const viewW = cardW + padding * 2
  const viewH = cardH + padding * 2
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setSize(viewW, viewH)
  renderer.setClearColor(0x000000, 0)
  overlay.append(renderer.domElement)

  const scene = new THREE.Scene()
  const fov = 36
  const camera = new THREE.PerspectiveCamera(fov, viewW / viewH, 0.1, 100)
  const planeH = 2.0
  const planeW = planeH * (cardW / cardH)
  // Position camera so the plane initially matches the card's exact pixel dimensions.
  const fullViewH = planeH * (viewH / cardH)
  const camZ = (fullViewH / 2) / Math.tan(THREE.MathUtils.degToRad(fov / 2))
  camera.position.set(0, 0, camZ)

  const ambient = new THREE.AmbientLight(0xffffff, 0.72)
  const keyLight = new THREE.DirectionalLight(0xfffaf0, 1.15)
  keyLight.position.set(2.4, 3.2, 4.0)
  const rimLight = new THREE.DirectionalLight(0xdce6ff, 0.45)
  rimLight.position.set(-2.5, -1.8, 2.5)
  scene.add(ambient, keyLight, rimLight)

  const texture = new THREE.CanvasTexture(textureCanvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const geometry = new THREE.PlaneGeometry(planeW, planeH, 34, 42)
  const material = new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 0.86,
    metalness: 0.04,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 1
  })
  const mesh = new THREE.Mesh(geometry, material)
  scene.add(mesh)

  const posAttr = geometry.attributes.position as THREE.BufferAttribute
  const basePositions = new Float32Array(posAttr.array.length)
  basePositions.set(posAttr.array as Float32Array)

  const folds = generateFolds(foldCount)
  const phaseA = Math.random() * Math.PI * 2
  const phaseB = Math.random() * Math.PI * 2
  const tumbleX = (Math.random() - 0.5) * 0.55
  const tumbleY = (Math.random() - 0.5) * 0.65
  const tumbleZ = (Math.random() - 0.5) * 0.4

  const totalMs = crumpleDurationMs + vanishDurationMs

  await new Promise<void>((resolve) => {
    const start = performance.now()

    const tick = (now: number) => {
      const elapsed = now - start
      const crumpleT = Math.min(1, elapsed / crumpleDurationMs)
      const c = easeOutCubic(crumpleT) * crumpleAmount
      const vanishT = elapsed > crumpleDurationMs ? Math.min(1, (elapsed - crumpleDurationMs) / vanishDurationMs) : 0
      const v = easeInQuad(vanishT)

      const arr = posAttr.array as Float32Array
      for (let i = 0; i < arr.length; i += 3) {
        let x = basePositions[i]!
        let y = basePositions[i + 1]!
        let z = basePositions[i + 2]!

        // Multi-plane paper folds
        for (let f = 0; f < folds.length; f++) {
          const fold = folds[f]!
          const dist = x * fold.nx + y * fold.ny - fold.offset
          const sharp = Math.pow(Math.abs(dist), 1 + (1 - foldSharpness) * 0.6)
          const foldAmount = c * fold.angle * (1 - creaseStrength * 0.4)
          if (dist > 0) {
            const pull = Math.min(0.45, foldAmount * 0.28)
            x -= fold.nx * dist * pull
            y -= fold.ny * dist * pull
            z += fold.sign * sharp * foldAmount * 0.42
          } else {
            z -= fold.sign * sharp * foldAmount * 0.14
          }
        }

        // High-frequency paper wrinkles
        const w1 = Math.sin(x * 7.5 + y * 5.2 + phaseA) * Math.cos(y * 6.8 - x * 4.1 + phaseB)
        const w2 = Math.sin(x * 13.0 - y * 11.0 + phaseB) * 0.45
        z += (w1 + w2) * wrinkleDepth * c * 0.22

        // Radial contraction into a crumpled ball
        const radialScale = 1 - c * 0.58 - v * 0.35
        x *= radialScale
        y *= radialScale
        z *= 1 - v * 0.45

        arr[i] = x
        arr[i + 1] = y
        arr[i + 2] = z
      }

      posAttr.needsUpdate = true
      geometry.computeVertexNormals()

      mesh.rotation.x = tumbleX * c + v * 0.45
      mesh.rotation.y = tumbleY * c + v * 0.65
      mesh.rotation.z = tumbleZ * c + v * 0.35
      mesh.position.y = -v * 0.45
      material.opacity = 1 - v

      renderer!.render(scene, camera)

      if (elapsed < totalMs) {
        requestAnimationFrame(tick)
      } else {
        geometry.dispose()
        material.dispose()
        texture.dispose()
        renderer!.dispose()
        overlay.remove()
        resolve()
      }
    }

    renderer!.render(scene, camera)
    requestAnimationFrame(tick)
  })
}
