import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { Grid } from '@pmndrs/vanilla/core/Grid.js'
import type { SceneObject } from '../shared/ipc'
import { isMotionReduced } from './motion'
import { HANDWRITING } from './sketchStyle'
import {
  applyCsgCutouts,
  buildGeometryForSpec,
  buildScenePart,
  createPartMaterial,
  disposeObject,
  normalizeGeometryForCsg,
  type BuiltPart
} from './sceneGeometry'

export {
  applyCsgCutouts,
  buildGeometryForSpec,
  buildScenePart,
  createPartMaterial,
  disposeObject,
  normalizeGeometryForCsg,
  type BuiltPart
}

/**
 * 3D scene cards: the parts the model listed, built from simple shapes (plus
 * rounded boxes, CSG cutouts, and material finishes) and lit like a product
 * shot with studio IBL. It turns slowly until they grab it (drag to turn,
 * scroll to zoom), parts pop in as their step comes, the current step's parts
 * glow, and labels stay pinned beside the parts they name. Loaded only when a
 * scene card arrives, so the overlay starts as fast as before.
 */

const POP_IN_MS = 520
const SPIN_RADIANS_PER_SECOND = 2.4
/** The camera's three-quarter view: from front-right, a little above. */
const VIEW_DIRECTION = new THREE.Vector3(1, 0.55, 1.3).normalize()
/** How quickly the camera closes on a new framing: most of the way in about half a second. */
const GLIDE_PER_SECOND = 5
/** Where a label may sit, in label-heights from just above its part. */
const LABEL_SHIFTS = [0, -1, 1, -2]
/** A label sits this far above its part, on a short line down to it. */
const LABEL_GAP_PX = 10
const UP = new THREE.Vector3(0, 1, 0)
/** A press that moves less than this is a click on a part; more, and it was a drag to turn the model. */
const CLICK_SLOP_PX = 5
/** How much a part under the pointer lights up, so they can see it can be clicked. */
const HOVER_GLOW = 0.22

export interface SceneView {
  /** The parts so far: new ones pop in, changed ones are rebuilt, the rest stay as they are. */
  render(objects: SceneObject[]): void
  /** Parts up to `step` shown, its own parts glowing; parts of later steps hidden. */
  showStep(step: number, animate: boolean): void
  highestStep(): number
  /**
   * While set, a part under the pointer lights up, and a click on it (not a drag) calls this with its index in the
   * objects; a click on nothing calls it with null. Null turns clicking off.
   */
  onPick(listener: ((index: number | null) => void) | null): void
  /** One part held up: solid and glowing, the rest see-through, only its name showing. Null lets it go. */
  pickPart(index: number | null): void
  /** Where a part is on the page now (window points), for something to point at it; null when it isn't shown. */
  partRect(index: number): { left: number; top: number; right: number; bottom: number } | null
  /** The picture with its labels, as a canvas. */
  snapshot(): HTMLCanvasElement
  /** Releases GPU buffers, materials, environment map, observer, and animation loop. */
  dispose(): void
}

/** Null when this computer can't draw 3D (no WebGL). */
export function createSceneView(stage: HTMLElement): SceneView | null {
  let renderer: THREE.WebGLRenderer
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
  } catch {
    return null
  }
  // 1.5x is sharp on a Retina screen at about half the pixels of 2x, which an older Mac feels every frame.
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5))
  renderer.setClearColor(0x000000, 0)
  // Neutral keeps a part the colour it was given (ACES pushed reds to orange and washed out blues).
  renderer.toneMapping = THREE.NeutralToneMapping
  renderer.toneMappingExposure = 1
  // Soft shadows: parts shade each other and sit on the floor instead of floating over it.
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap

  const canvas = renderer.domElement
  canvas.className = 'card-visual__canvas'
  const labelLayer = document.createElement('div')
  labelLayer.className = 'card-visual__labels'
  const hint = document.createElement('div')
  hint.className = 'card-visual__hint'
  hint.textContent = 'Drag to turn · scroll to zoom'
  stage.append(canvas, labelLayer, hint)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(36, 1.6, 0.01, 10_000)

  // Toon-shaded parts take their light from the lamps alone: no reflection environment to build (that was the
  // hitch as a model opened).

  scene.add(new THREE.HemisphereLight(0xffffff, 0x2a2a35, 1.1))
  const keyLight = new THREE.DirectionalLight(0xffffff, 2.0)
  keyLight.position.set(8, 14, 10)
  keyLight.castShadow = true
  keyLight.shadow.mapSize.set(1024, 1024)
  keyLight.shadow.radius = 4
  keyLight.shadow.bias = -0.0004
  keyLight.shadow.normalBias = 0.02
  scene.add(keyLight.target)
  const rimLight = new THREE.DirectionalLight(0x9db4ff, 0.9)
  rimLight.position.set(-10, 6, -8)
  scene.add(keyLight, rimLight)

  const grid = Grid({
    args: [1, 1],
    cellSize: 0.05,
    cellThickness: 0.5,
    cellColor: new THREE.Color(0x34343c),
    sectionSize: 0.25,
    sectionThickness: 0.9,
    sectionColor: new THREE.Color(0x5a5a66),
    fadeDistance: 30,
    fadeStrength: 1.5,
    infiniteGrid: false,
    side: THREE.DoubleSide
  })
  // The grid read as a CAD tool; the model stands on its own shadow on the studio backdrop instead.
  grid.mesh.visible = false
  scene.add(grid.mesh)
  // A floor that shows nothing but the shadows on it.
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.45 }))
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  scene.add(floor)

  const motionReduced = isMotionReduced()
  const controls = new OrbitControls(camera, canvas)
  controls.enableDamping = true
  controls.autoRotate = !motionReduced
  controls.autoRotateSpeed = 1.1
  let hasUserMoved = false
  controls.addEventListener('start', () => {
    hasUserMoved = true
    controls.autoRotate = false
    hint.classList.add('is-gone')
  })

  const parts: BuiltPart[] = []
  let shownStep = Number.POSITIVE_INFINITY
  /** The part they clicked, held up until they click elsewhere or step through the picture. */
  let pickedIndex: number | null = null
  let hoveredIndex: number | null = null
  let pickListener: ((index: number | null) => void) | null = null
  /**
   * Where the camera is headed: the middle of the model and how far from it everything fits. Parts arrive one by one
   * while it is explained, and each used to put the camera there at once and back at its starting angle, undoing the
   * slow turn: the model jumped with every part (26 Nov). The camera now glides there from where it is.
   */
  let fit: { centre: THREE.Vector3; distance: number } | null = null

  const resize = (): void => {
    const width = stage.clientWidth
    const height = stage.clientHeight
    if (!width || !height) return
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
  }
  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(stage)

  /**
   * Everything in view from a three-quarter angle, as close as it can be while it stays in frame all the way
   * round its slow turn; the grid just under it. Only until they move it themselves.
   */
  const frame = (): void => {
    const box = new THREE.Box3()
    for (const part of parts) box.union(part.bounds)
    if (box.isEmpty()) return
    const centre = box.getCenter(new THREE.Vector3())
    // Each part's own corners, not the whole box's: a plane is a cross, and its box is mostly empty air.
    const corners = parts.flatMap(({ bounds }) =>
      [0, 1, 2, 3, 4, 5, 6, 7].map((index) => new THREE.Vector3(index & 1 ? bounds.max.x : bounds.min.x, index & 2 ? bounds.max.y : bounds.min.y, index & 4 ? bounds.max.z : bounds.min.z))
    )
    const probe = camera.clone()
    probe.near = 0.001
    probe.far = 1e6
    probe.updateProjectionMatrix()
    let distance = 0
    for (const turn of [0, 0.25, 0.5, 0.75]) {
      const direction = VIEW_DIRECTION.clone().applyAxisAngle(UP, turn * Math.PI)
      let near = 0.01
      let far = 1e5
      for (let halving = 0; halving < 28; halving++) {
        const tried = Math.sqrt(near * far)
        probe.position.copy(centre).addScaledVector(direction, tried)
        probe.lookAt(centre)
        probe.updateMatrixWorld()
        const fits = corners.every((corner) => {
          const point = corner.clone().project(probe)
          return point.z < 1 && Math.abs(point.x) <= 0.86 && Math.abs(point.y) <= 0.78
        })
        if (fits) far = tried
        else near = tried
      }
      distance = Math.max(distance, far)
    }
    const size = box.getSize(new THREE.Vector3())
    const reach = Math.max(size.x, size.y, size.z, 0.5)
    // The first fit is where the camera starts; later ones are glided to (see glideToFit).
    if (!fit) {
      controls.target.copy(centre)
      camera.position.copy(centre).addScaledVector(VIEW_DIRECTION, distance)
    }
    fit = { centre, distance }
    camera.near = distance / 200
    camera.far = distance * 50
    camera.updateProjectionMatrix()
    grid.mesh.position.set(centre.x, box.min.y - reach * 0.01, centre.z)
    floor.position.set(centre.x, box.min.y - reach * 0.005, centre.z)
    floor.scale.setScalar(reach * 4)
    // The key light keeps its direction and is fitted round the model, so its shadows are sharp at any size.
    const lightDirection = new THREE.Vector3(8, 14, 10).normalize()
    keyLight.position.copy(centre).addScaledVector(lightDirection, reach * 3)
    keyLight.target.position.copy(centre)
    const shadowCamera = keyLight.shadow.camera
    shadowCamera.left = shadowCamera.bottom = -reach * 1.5
    shadowCamera.right = shadowCamera.top = reach * 1.5
    shadowCamera.near = reach * 0.5
    shadowCamera.far = reach * 6
    shadowCamera.updateProjectionMatrix()
    grid.mesh.scale.setScalar(reach * 2.2)
    grid.mesh.updateMatrixWorld()
    const gridUniforms = (grid.mesh.material as THREE.ShaderMaterial).uniforms
    if (gridUniforms?.['fadeDistance']) {
      gridUniforms['fadeDistance'].value = Math.max(reach * 6, 30)
    }
    controls.update()
    grid.update(camera)
  }

  const isShown = (part: BuiltPart): boolean => part.spec.step <= shownStep
  /** A part they clicked is the focus; otherwise some part belonging to the step being shown is, and the rest step back. */
  const hasFocus = (): boolean => pickedIndex !== null || parts.some((part) => part.spec.step > 0 && part.spec.step === shownStep)
  const isInFocus = (part: BuiltPart, index: number): boolean => (pickedIndex !== null ? index === pickedIndex : part.spec.step === shownStep)

  /** While a step is shown, its parts stay solid and everything else turns see-through, so an engine inside a body shows. */
  const applyFocus = (): void => {
    const isFocused = hasFocus()
    for (const [index, part] of parts.entries()) {
      const opacity = isFocused && !isInFocus(part, index) ? Math.min(part.spec.opacity, 0.22) : part.spec.opacity
      for (const material of part.materials) {
        const isSeeThrough = opacity < 1
        if (material.transparent !== isSeeThrough) material.needsUpdate = true
        material.transparent = isSeeThrough
        material.opacity = opacity
        material.depthWrite = !isSeeThrough
      }
      // A part stepping back loses its chalk outline too, so only what's being explained stands out.
      part.holder.traverse((child) => {
        if (child.userData['isOutline']) child.visible = opacity >= 0.5
      })
    }
  }

  const removePart = (part: BuiltPart): void => {
    scene.remove(part.holder)
    disposeObject(part.holder)
    part.label?.remove()
  }

  const addPart = (spec: SceneObject, key: string, animate: boolean): BuiltPart => {
    const part = buildScenePart(spec, key)
    // See-through parts let light through: they take shadows but don't cast them.
    part.holder.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || child.userData['isOutline']) return
      child.castShadow = spec.opacity >= 0.5
      child.receiveShadow = true
    })
    if (part.label) {
      // Its name is the plainest thing to click.
      part.label.addEventListener('click', () => {
        const index = parts.indexOf(part)
        if (pickListener && index >= 0) pickListener(index)
      })
      labelLayer.append(part.label)
    }
    part.holder.visible = isShown(part)
    part.shownAtMs = animate && !motionReduced && part.holder.visible ? performance.now() : null
    if (part.shownAtMs !== null) part.holder.scale.setScalar(0.0001)
    scene.add(part.holder)
    return part
  }

  let frameId = 0
  let lastFrameMs = performance.now()
  let hasBeenOnPage = false
  let isDisposed = false
  const projected = new THREE.Vector3()

  const dispose = (): void => {
    if (isDisposed) return
    isDisposed = true
    cancelAnimationFrame(frameId)
    resizeObserver.disconnect()
    controls.dispose()
    parts.splice(0).forEach(removePart)
    scene.remove(grid.mesh, floor)
    floor.geometry.dispose()
    floor.material.dispose()
    grid.mesh.geometry.dispose()
    const gridMats = Array.isArray(grid.mesh.material) ? grid.mesh.material : [grid.mesh.material]
    for (const mat of gridMats) mat?.dispose()
    renderer.dispose()
    // Free the GPU context now: only so many can be open at once.
    renderer.forceContextLoss()
  }

  /**
   * Each label just above its part. While a step is shown only its parts are named; with everything showing,
   * a label that would cover another moves up or down out of its way, nearest parts placed first.
   */
  /** A label's size, measured once: its text never changes, and measuring every frame forced a layout each time. */
  const labelSizes = new WeakMap<HTMLElement, { width: number; height: number }>()
  /** Which slot each label sat in last frame: 0 just above its part, then one label-height up, down, or two up. */
  const labelShifts = new WeakMap<HTMLElement, number>()
  const sizeOf = (label: HTMLElement): { width: number; height: number } => {
    const known = labelSizes.get(label)
    if (known) return known
    const size = { width: label.offsetWidth, height: label.offsetHeight }
    // Not laid out yet (hidden): measured again next frame.
    if (size.width > 0) labelSizes.set(label, size)
    return size
  }
  const positionLabels = (): void => {
    const width = stage.clientWidth
    const height = stage.clientHeight
    const isFocused = hasFocus()
    // Every size read before anything is moved, so the page is laid out once per frame, not once per label.
    const labelled = parts
      .flatMap((part, index) => (part.label ? [{ part, index, label: part.label, point: projected.copy(part.anchor).project(camera).clone(), ...sizeOf(part.label) }] : []))
      .sort((first, second) => first.point.z - second.point.z)
    const placed: Array<{ left: number; right: number; top: number; bottom: number }> = []
    for (const { part, index, label, point, width: labelWidth, height: labelHeight } of labelled) {
      const isVisible = part.holder.visible && (!isFocused || isInFocus(part, index)) && point.z < 1 && Math.abs(point.x) < 1.1 && Math.abs(point.y) < 1.1
      label.classList.toggle('is-hidden', !isVisible)
      label.classList.toggle('is-current', isFocused && isInFocus(part, index))
      if (!isVisible) continue
      const x = ((point.x + 1) / 2) * width
      const boxAt = (bottom: number): { left: number; right: number; top: number; bottom: number } => ({ left: x - labelWidth / 2, right: x + labelWidth / 2, top: bottom - labelHeight, bottom })
      const isFree = (bottom: number): boolean => {
        const mine = boxAt(bottom)
        return !placed.some((other) => mine.left < other.right && mine.right > other.left && mine.top < other.bottom && mine.bottom > other.top)
      }
      const anchorY = ((1 - point.y) / 2) * height
      const restingBottom = anchorY - LABEL_GAP_PX
      // The slot it had last frame first, while it is still free: tried in a fixed order, a label hopped between slots
      // as the model turned and its neighbours moved by a pixel.
      const lastShift = labelShifts.get(label)
      const shifts = lastShift === undefined ? LABEL_SHIFTS : [lastShift, ...LABEL_SHIFTS.filter((shift) => shift !== lastShift)]
      const shift = shifts.find((tried) => isFree(restingBottom + tried * (labelHeight + 3)))
      const y = shift === undefined ? undefined : restingBottom + shift * (labelHeight + 3)
      if (shift === undefined) labelShifts.delete(label)
      else labelShifts.set(label, shift)
      // No room near its part: left out rather than stacked over the others (turning the model brings it back).
      if (y === undefined) {
        label.classList.add('is-hidden')
        continue
      }
      placed.push(boxAt(y))
      label.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`
      // A line back to its part: down from a label above it, up from one moved below it.
      const isAbove = y <= anchorY
      label.classList.toggle('is-below', !isAbove)
      label.style.setProperty('--leader', `${Math.max(0, isAbove ? anchorY - y : y - labelHeight - anchorY)}px`)
    }
  }

  /**
   * The part under a point of the canvas: the nearest solid one, so a see-through casing doesn't stop a click on what
   * is inside it (the nearest see-through one when nothing solid is there). Only the parts' own surfaces count: not
   * their outlines, and not their chalk lines, which a ray "hits" from well off them.
   */
  const raycaster = new THREE.Raycaster()
  const pointer = new THREE.Vector2()
  const partAt = (clientX: number, clientY: number): number | null => {
    const bounds = canvas.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return null
    pointer.set(((clientX - bounds.left) / bounds.width) * 2 - 1, -((clientY - bounds.top) / bounds.height) * 2 + 1)
    camera.updateMatrixWorld()
    raycaster.setFromCamera(pointer, camera)
    const owners = new Map<THREE.Object3D, number>()
    parts.forEach((part, index) => {
      if (!part.holder.visible) return
      part.holder.traverse((child) => {
        if (child instanceof THREE.Mesh && !child.userData['isOutline']) owners.set(child, index)
      })
    })
    const hits = raycaster.intersectObjects([...owners.keys()], false)
    const isSolid = (index: number): boolean => parts[index]!.materials.some((material) => material.opacity >= 0.5)
    const hit = hits.find((candidate) => isSolid(owners.get(candidate.object)!)) ?? hits[0]
    return hit ? (owners.get(hit.object) ?? null) : null
  }
  /** Where the pointer moved to, looked at once in the next frame (not on every move, and not again while it rests). */
  let pointerAt: { x: number; y: number } | null = null
  let pressedAt: { x: number; y: number } | null = null
  canvas.addEventListener('pointermove', (event) => {
    pointerAt = pickListener ? { x: event.clientX, y: event.clientY } : null
  })
  canvas.addEventListener('pointerleave', () => {
    pointerAt = null
    hoveredIndex = null
    canvas.style.cursor = ''
  })
  canvas.addEventListener('pointerdown', (event) => {
    pressedAt = { x: event.clientX, y: event.clientY }
  })
  canvas.addEventListener('pointerup', (event) => {
    const pressed = pressedAt
    pressedAt = null
    if (!pressed || !pickListener || Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > CLICK_SLOP_PX) return
    pickListener(partAt(event.clientX, event.clientY))
  })
  const updateHover = (): void => {
    if (!pickListener || !pointerAt || pressedAt) return
    hoveredIndex = partAt(pointerAt.x, pointerAt.y)
    pointerAt = null
    canvas.style.cursor = hoveredIndex === null ? '' : 'pointer'
  }

  /** A step of the way to the latest fit, keeping the angle the slow turn has reached. */
  const glideToFit = (deltaSeconds: number): void => {
    if (!fit || hasUserMoved) return
    const share = motionReduced ? 1 : 1 - Math.exp(-deltaSeconds * GLIDE_PER_SECOND)
    const offset = camera.position.clone().sub(controls.target)
    const distanceNow = offset.length()
    controls.target.lerp(fit.centre, share)
    const distance = distanceNow + (fit.distance - distanceNow) * share
    camera.position.copy(controls.target).addScaledVector(offset.normalize(), distance)
  }

  const tick = (nowMs: number): void => {
    if (isDisposed) return
    frameId = requestAnimationFrame(tick)
    // Built before it's on the page; once its card is closed and gone, everything is let go.
    if (!stage.isConnected) {
      if (hasBeenOnPage) dispose()
      return
    }
    hasBeenOnPage = true
    const deltaSeconds = Math.min(0.05, (nowMs - lastFrameMs) / 1000)
    lastFrameMs = nowMs
    const pulse = 0.3 + 0.18 * Math.sin(nowMs / 280)
    updateHover()
    for (const [index, part] of parts.entries()) {
      if (part.shownAtMs !== null) {
        const progress = Math.min(1, (nowMs - part.shownAtMs) / POP_IN_MS)
        part.holder.scale.setScalar(Math.max(0.0001, easeOutBack(progress)))
        if (progress >= 1) part.shownAtMs = null
      }
      if (part.spec.spin) part.spinner.rotation[part.spec.spin] += deltaSeconds * SPIN_RADIANS_PER_SECOND
      const isGlowing = pickedIndex !== null ? index === pickedIndex : part.spec.step > 0 && part.spec.step === shownStep
      const glow = isGlowing ? pulse : index === hoveredIndex ? HOVER_GLOW : 0
      for (const material of part.materials) material.emissiveIntensity = glow
    }
    glideToFit(deltaSeconds)
    controls.update()
    grid.update(camera)
    renderer.render(scene, camera)
    positionLabels()
  }
  frameId = requestAnimationFrame(tick)

  return {
    render(objects) {
      if (isDisposed) return
      objects.forEach((spec, index) => {
        const key = JSON.stringify(spec)
        const existing = parts[index]
        if (existing?.key === key) return
        if (existing) removePart(existing)
        parts[index] = addPart(spec, key, true)
      })
      parts.splice(objects.length).forEach(removePart)
      if (pickedIndex !== null && pickedIndex >= parts.length) pickedIndex = null
      if (hoveredIndex !== null && hoveredIndex >= parts.length) hoveredIndex = null
      applyFocus()
      if (!hasUserMoved) frame()
    },
    showStep(step, animate) {
      if (isDisposed) return
      shownStep = step
      // Stepping through the picture lets go of a part they clicked.
      pickedIndex = null
      const nowMs = performance.now()
      for (const part of parts) {
        const wasVisible = part.holder.visible
        part.holder.visible = isShown(part)
        if (!wasVisible && part.holder.visible && animate && !motionReduced) {
          part.shownAtMs = nowMs
          part.holder.scale.setScalar(0.0001)
        }
      }
      applyFocus()
    },
    highestStep: () => Math.max(0, ...parts.map((part) => part.spec.step)),
    onPick(listener) {
      pickListener = listener
      stage.classList.toggle('is-pickable', Boolean(listener))
      hint.textContent = listener ? 'Drag to turn · click a part to ask' : 'Drag to turn · scroll to zoom'
      if (listener) return
      pointerAt = null
      hoveredIndex = null
      canvas.style.cursor = ''
    },
    pickPart(index) {
      if (isDisposed) return
      pickedIndex = index !== null && parts[index] ? index : null
      applyFocus()
    },
    partRect(index) {
      const part = parts[index]
      if (isDisposed || !part?.holder.visible) return null
      const bounds = canvas.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return null
      camera.updateMatrixWorld()
      const { min, max } = part.bounds
      let left = Number.POSITIVE_INFINITY
      let top = Number.POSITIVE_INFINITY
      let right = Number.NEGATIVE_INFINITY
      let bottom = Number.NEGATIVE_INFINITY
      for (let corner = 0; corner < 8; corner++) {
        const point = new THREE.Vector3(corner & 1 ? max.x : min.x, corner & 2 ? max.y : min.y, corner & 4 ? max.z : min.z).project(camera)
        if (point.z > 1) continue
        const x = bounds.left + ((point.x + 1) / 2) * bounds.width
        const y = bounds.top + ((1 - point.y) / 2) * bounds.height
        left = Math.min(left, x)
        right = Math.max(right, x)
        top = Math.min(top, y)
        bottom = Math.max(bottom, y)
      }
      if (!Number.isFinite(left)) return null
      // Only the part of it inside the picture.
      const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value))
      return {
        left: clamp(left, bounds.left, bounds.right),
        right: clamp(right, bounds.left, bounds.right),
        top: clamp(top, bounds.top, bounds.bottom),
        bottom: clamp(bottom, bounds.top, bounds.bottom)
      }
    },
    snapshot() {
      grid.update(camera)
      renderer.render(scene, camera)
      const picture = document.createElement('canvas')
      picture.width = canvas.width
      picture.height = canvas.height
      const context = picture.getContext('2d')!
      context.drawImage(canvas, 0, 0)
      // Labels where they are on screen, as pills like the card's.
      const stageBounds = stage.getBoundingClientRect()
      const scale = canvas.width / Math.max(stageBounds.width, 1)
      context.font = `700 ${13 * scale}px ${HANDWRITING}`
      context.textBaseline = 'middle'
      for (const part of parts) {
        if (!part.label || part.label.classList.contains('is-hidden')) continue
        const bounds = part.label.getBoundingClientRect()
        const left = (bounds.left - stageBounds.left) * scale
        const top = (bounds.top - stageBounds.top) * scale
        const leader = parseFloat(part.label.style.getPropertyValue('--leader')) * scale || 0
        const middle = left + (bounds.width * scale) / 2
        context.strokeStyle = 'rgba(255, 255, 255, 0.4)'
        context.lineWidth = scale
        context.beginPath()
        if (part.label.classList.contains('is-below')) {
          context.moveTo(middle, top)
          context.lineTo(middle, top - leader)
        } else {
          context.moveTo(middle, top + bounds.height * scale)
          context.lineTo(middle, top + bounds.height * scale + leader)
        }
        context.stroke()
        context.fillStyle = 'rgba(28, 28, 32, 0.85)'
        context.beginPath()
        context.roundRect(left, top, bounds.width * scale, bounds.height * scale, (bounds.height * scale) / 2)
        context.fill()
        context.fillStyle = part.spec.color
        context.beginPath()
        context.arc(left + 10 * scale, top + (bounds.height * scale) / 2, 3 * scale, 0, Math.PI * 2)
        context.fill()
        context.fillStyle = '#F5F5F7'
        context.fillText(part.label.textContent ?? '', left + 18 * scale, top + (bounds.height * scale) / 2)
      }
      return picture
    },
    dispose
  }
}

function easeOutBack(progress: number): number {
  const overshoot = 1.5
  return 1 + (overshoot + 1) * Math.pow(progress - 1, 3) + overshoot * Math.pow(progress - 1, 2)
}
