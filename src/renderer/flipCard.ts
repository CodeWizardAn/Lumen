/**
 * Interactive 3D FlipCard component with pointer tilt, specular glare,
 * spring-like flip animation, and hover elevation.
 */
export interface FlipCardOptions {
  front: HTMLElement
  back: HTMLElement
  axis?: 'x' | 'y'
  flipOnClick?: boolean
  tilt?: boolean
  tiltMax?: number
  glare?: boolean
  glareOpacity?: number
  hoverScale?: number
  perspective?: number
  height?: number
  radius?: number
  background?: string
  color?: string
  shadow?: boolean
  shadowOpacity?: number
  onFlipChange?: (flipped: boolean) => void
}

/**
 * Builds a 3D flippable card element with tilt, glare, and click-to-flip behavior.
 * Ignores clicks on interactive controls (buttons, textareas, inputs, links).
 */
export function createFlipCard(opts: FlipCardOptions): HTMLElement {
  const axis = opts.axis ?? 'y'
  const flipOnClick = opts.flipOnClick ?? true
  const tilt = opts.tilt ?? true
  const tiltMax = opts.tiltMax ?? 12
  const glare = opts.glare ?? true
  const glareOpacity = opts.glareOpacity ?? 0.22
  const hoverScale = opts.hoverScale ?? 1.03
  const perspective = opts.perspective ?? 1100
  const height = opts.height ?? 360
  const radius = opts.radius ?? 22
  const background = opts.background ?? '#27272a'
  const color = opts.color ?? '#f5f5f5'
  const shadow = opts.shadow ?? true
  const shadowOpacity = opts.shadowOpacity ?? 0.45

  const root = document.createElement('div')
  root.className = 'flip-card'
  root.style.perspective = `${perspective}px`
  root.style.height = `${height}px`
  root.style.setProperty('--flip-radius', `${radius}px`)
  root.style.setProperty('--flip-bg', background)
  root.style.setProperty('--flip-fg', color)
  root.style.setProperty('--flip-hover-scale', String(hoverScale))
  root.style.setProperty('--flip-glare-max', String(glareOpacity))
  root.style.setProperty(
    '--flip-shadow',
    shadow ? `0 18px 40px -10px rgba(0, 0, 0, ${shadowOpacity})` : 'none'
  )

  const inner = document.createElement('div')
  inner.className = 'flip-card__inner'

  const frontFace = document.createElement('div')
  frontFace.className = 'flip-card__face flip-card__face--front'
  frontFace.append(opts.front)

  const backFace = document.createElement('div')
  backFace.className = 'flip-card__face flip-card__face--back'
  backFace.style.transform = axis === 'x' ? 'rotateX(180deg)' : 'rotateY(180deg)'
  backFace.append(opts.back)

  const glareFront = document.createElement('div')
  glareFront.className = 'flip-card__glare'
  const glareBack = document.createElement('div')
  glareBack.className = 'flip-card__glare'
  if (glare) {
    frontFace.append(glareFront)
    backFace.append(glareBack)
  }

  inner.append(frontFace, backFace)
  root.append(inner)

  let isFlipped = false
  let isHovered = false
  let tiltX = 0
  let tiltY = 0
  let dragStartX = 0
  let dragStartY = 0
  let didDrag = false

  const applyTransform = (): void => {
    const flipRot = isFlipped ? (axis === 'x' ? 'rotateX(180deg)' : 'rotateY(180deg)') : ''
    const scale = isHovered ? hoverScale : 1
    const tiltRot = tilt && isHovered ? `rotateX(${tiltX.toFixed(2)}deg) rotateY(${tiltY.toFixed(2)}deg)` : ''
    inner.style.transform = `scale(${scale}) ${tiltRot} ${flipRot}`.trim()
  }

  const toggleFlip = (next?: boolean): void => {
    isFlipped = next ?? !isFlipped
    root.classList.toggle('is-flipped', isFlipped)
    applyTransform()
    opts.onFlipChange?.(isFlipped)
  }

  root.addEventListener('pointerenter', () => {
    isHovered = true
    applyTransform()
  })

  root.addEventListener('pointermove', (e) => {
    const rect = root.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const px = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))

    if (tilt) {
      tiltX = (0.5 - py) * 2 * tiltMax
      tiltY = (px - 0.5) * 2 * tiltMax
      applyTransform()
    }
    if (glare) {
      const gx = `${(px * 100).toFixed(1)}%`
      const gy = `${(py * 100).toFixed(1)}%`
      const bg = `radial-gradient(circle at ${gx} ${gy}, rgba(255, 255, 255, ${glareOpacity}), transparent 62%)`
      glareFront.style.background = bg
      glareBack.style.background = bg
      glareFront.style.opacity = '1'
      glareBack.style.opacity = '1'
    }
  })

  root.addEventListener('pointerleave', () => {
    isHovered = false
    tiltX = 0
    tiltY = 0
    applyTransform()
    if (glare) {
      glareFront.style.opacity = '0'
      glareBack.style.opacity = '0'
    }
  })

  root.addEventListener('pointerdown', (e) => {
    dragStartX = e.clientX
    dragStartY = e.clientY
    didDrag = false
  })

  root.addEventListener('pointerup', (e) => {
    const dist = Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY)
    didDrag = dist > 8
  })

  root.addEventListener('click', (e) => {
    if (!flipOnClick || didDrag) return
    const target = e.target as HTMLElement | null
    if (target?.closest('button, a, input, textarea, select, label')) return
    toggleFlip()
  })

  return root
}
