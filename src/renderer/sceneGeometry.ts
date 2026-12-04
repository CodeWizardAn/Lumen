import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three-stdlib'
import { ADDITION, Brush, Evaluator, INTERSECTION, SUBTRACTION, type CSGOperation } from 'three-bvh-csg'
import type { CsgOperation, SceneCutout, SceneFinish, SceneObject } from '../shared/ipc'

export const EDGE_ANGLE_DEGREES = 30
/** Creases drawn in chalk, like the lines of the whiteboard sketches. */
export const EDGE_MATERIAL = new THREE.LineBasicMaterial({ color: 0xf2efe8, transparent: true, opacity: 0.45 })

/**
 * The look of a 3D model: an illustrated textbook figure, not a glossy render. Parts are shaded in a few flat tones
 * (toon shading) and outlined in chalk, so each one reads as one clear shape at a glance, the way a teacher's
 * drawing does. It is also lighter on the GPU than the physically based materials it replaces.
 */
export type PartMaterial = THREE.MeshToonMaterial

/** Light falls in bands: shadow, mid, lit; a fourth, brighter band reads as a shine on metal. */
function toneRamp(tones: readonly number[]): THREE.DataTexture {
  const ramp = new THREE.DataTexture(new Uint8Array(tones.flatMap((tone) => [tone, tone, tone, 255])), tones.length, 1, THREE.RGBAFormat)
  ramp.minFilter = THREE.NearestFilter
  ramp.magFilter = THREE.NearestFilter
  ramp.generateMipmaps = false
  ramp.needsUpdate = true
  return ramp
}
const TONES = toneRamp([110, 185, 255])
const SHINY_TONES = toneRamp([95, 165, 225, 255])

/**
 * The chalk outline round a part: its back faces pushed out along their normals, the same few pixels thick however
 * far away the camera is, drawn behind the part so only the rim shows.
 */
export const OUTLINE_MATERIAL = new THREE.ShaderMaterial({
  uniforms: { color: { value: new THREE.Color(0xf2efe8) }, opacity: { value: 0.9 } },
  vertexShader: `
    void main() {
      vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
      vec3 viewNormal = normalize(normalMatrix * normal);
      viewPosition.xyz += viewNormal * (-viewPosition.z * 0.0045);
      gl_Position = projectionMatrix * viewPosition;
    }`,
  fragmentShader: `
    uniform vec3 color;
    uniform float opacity;
    void main() { gl_FragColor = vec4(color, opacity); }`,
  side: THREE.BackSide,
  transparent: true
})

/** Outlines every solid mesh of a part (see-through ones keep only their chalk creases, so the inside still shows). */
function addOutlines(part: THREE.Object3D, isSeeThrough: boolean): void {
  if (isSeeThrough) return
  const meshes: THREE.Mesh[] = []
  part.traverse((child) => {
    if (child instanceof THREE.Mesh && !child.userData['isOutline']) meshes.push(child)
  })
  for (const mesh of meshes) {
    const outline = new THREE.Mesh(mesh.geometry, OUTLINE_MATERIAL)
    outline.userData['isOutline'] = true
    outline.castShadow = false
    outline.receiveShadow = false
    mesh.add(outline)
  }
}

export interface BuiltPart {
  spec: SceneObject
  key: string
  holder: THREE.Group
  spinner: THREE.Object3D
  materials: PartMaterial[]
  label: HTMLElement | null
  /** Its box at full size, for framing the camera before it has popped in. */
  bounds: THREE.Box3
  /** Where its label sits: above its top. */
  anchor: THREE.Vector3
  shownAtMs: number | null
}

type CsgGeometry = THREE.BufferGeometry & { disposeBoundsTree?: () => void }

const MIN_DIMENSION = 0.001

function sanitizeDimension(value: number, fallback = 1): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.max(value, MIN_DIMENSION) : fallback
}

function isFiniteVector3(value: unknown): value is [number, number, number] {
  return Array.isArray(value) && value.length >= 3 && value.slice(0, 3).every((n) => typeof n === 'number' && Number.isFinite(n))
}

function isFiniteBoundingBox(box: THREE.Box3): boolean {
  return (
    Number.isFinite(box.min.x) &&
    Number.isFinite(box.min.y) &&
    Number.isFinite(box.min.z) &&
    Number.isFinite(box.max.x) &&
    Number.isFinite(box.max.y) &&
    Number.isFinite(box.max.z)
  )
}

function safeDisposeGeometry(geometry: THREE.BufferGeometry | null | undefined): void {
  if (!geometry) return
  ;(geometry as CsgGeometry).disposeBoundsTree?.()
  geometry.dispose()
}

export function createPartMaterial(colorHex: string, opacity: number, finish: SceneFinish = 'default'): PartMaterial {
  const color = new THREE.Color(colorHex || '#0A84FF')
  // Glass is a see-through part, drawn like one: tinted and light, not refracting.
  const wanted = finish === 'glass' ? Math.min(Number.isFinite(opacity) ? opacity : 1, 0.35) : opacity
  const clampedOpacity = Number.isFinite(wanted) ? Math.min(1, Math.max(0.15, wanted)) : 1
  const isTransparent = clampedOpacity < 1
  const mat = new THREE.MeshToonMaterial({
    color,
    gradientMap: finish === 'metal' ? SHINY_TONES : TONES,
    emissive: color.clone(),
    emissiveIntensity: 0,
    transparent: isTransparent,
    opacity: clampedOpacity,
    // See-through casings shouldn't hide what's inside them.
    depthWrite: !isTransparent,
    side: isTransparent ? THREE.DoubleSide : THREE.FrontSide
  })
  mat.userData['finish'] = finish
  return mat
}

function cloneMaterialWithColor(baseMaterial: THREE.Material, colorHex: string): THREE.Material {
  let color: THREE.Color
  try {
    color = new THREE.Color(colorHex)
  } catch {
    return baseMaterial
  }
  const cloned = baseMaterial.clone()
  if (cloned instanceof THREE.MeshToonMaterial) {
    cloned.color.copy(color)
    cloned.emissive.copy(color)
    cloned.emissiveIntensity = 0
  }
  return cloned
}

function buildRoundedBoxGeometry(size: [number, number, number], radius?: number | null): THREE.BufferGeometry {
  const width = sanitizeDimension(size[0])
  const height = sanitizeDimension(size[1])
  const depth = sanitizeDimension(size[2])
  const minSide = Math.min(width, height, depth)
  if (minSide <= 0.002) return new THREE.BoxGeometry(width, height, depth)
  const defaultRadius = minSide * 0.12
  const requested = typeof radius === 'number' && Number.isFinite(radius) ? radius : defaultRadius
  if (requested <= 0) return new THREE.BoxGeometry(width, height, depth)
  // Clamp strictly inside (0, minSide / 2) so RoundedBoxGeometry.getUv never divides 0 / 0.
  const clampedRadius = Math.max(minSide * 0.005, Math.min(requested, minSide * 0.48))
  return new RoundedBoxGeometry(width, height, depth, 3, clampedRadius)
}

/** A profile [radius, height] turned a full circle about the y axis: casings, nozzles, bodies, bottles. */
export function latheGeometry(profile: Array<[number, number]>): THREE.BufferGeometry {
  return new THREE.LatheGeometry(
    profile.map(([radius, height]) => new THREE.Vector2(Math.abs(radius), height)),
    56
  )
}

/** A flat outline in the x-y plane given its thickness along z, centred on z: wings, fins, brackets, boards. */
export function extrudedGeometry(outline: Array<[number, number]>, thickness: number): THREE.BufferGeometry {
  const depth = Math.max(Number.isFinite(thickness) ? thickness : 0.05, 0.05)
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)))
  const bevel = Math.min(depth * 0.25, 0.04)
  const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2 })
  geometry.translate(0, 0, -depth / 2)
  return geometry
}

/** A solid at unit size (scaled to its part); capsule and rounded-box are built at real proportions so ends/corners stay round. */
function solidGeometry(spec: Pick<SceneObject, 'shape' | 'size' | 'radius'>): THREE.BufferGeometry {
  switch (spec.shape) {
    case 'sphere':
      return new THREE.SphereGeometry(0.5, 40, 24)
    case 'cylinder':
      return new THREE.CylinderGeometry(0.5, 0.5, 1, 40)
    case 'cone':
      return new THREE.ConeGeometry(0.5, 1, 40)
    case 'torus':
      return new THREE.TorusGeometry(0.4, 0.1, 20, 64)
    case 'capsule': {
      const width = sanitizeDimension(spec.size[0])
      const height = sanitizeDimension(spec.size[1])
      const depth = sanitizeDimension(spec.size[2])
      const radius = Math.min(width, depth) / 2
      return new THREE.CapsuleGeometry(radius, Math.max(height - radius * 2, 0), 10, 28)
    }
    case 'rounded-box':
      return buildRoundedBoxGeometry(spec.size, spec.radius)
    default:
      return new THREE.BoxGeometry(1, 1, 1)
  }
}

/** Builds a BufferGeometry for any of the 12 SceneShape types. */
export function buildGeometryForSpec(spec: SceneObject): THREE.BufferGeometry {
  if (spec.shape === 'tube') {
    const pts = spec.points && spec.points.length >= 2 ? spec.points : [[0, -0.5, 0], [0, 0.5, 0]]
    const curve = new THREE.CatmullRomCurve3(pts.map((point) => new THREE.Vector3(...point)))
    const tubeRadius = Math.max(sanitizeDimension(spec.size[0], 0.02) / 2, 0.01)
    const geometry = new THREE.TubeGeometry(curve, Math.min(256, pts.length * 24), tubeRadius, 12, false)
    geometry.computeBoundingBox()
    if (geometry.boundingBox) {
      const centre = geometry.boundingBox.getCenter(new THREE.Vector3())
      geometry.translate(-centre.x, -centre.y, -centre.z)
    }
    return geometry
  }
  if (spec.shape === 'arrow') {
    const pts = spec.points && spec.points.length >= 2 ? spec.points : [spec.position, [spec.position[0], spec.position[1] + 1, spec.position[2]]]
    const from = new THREE.Vector3(...pts[0]!)
    const to = new THREE.Vector3(...pts[1]!)
    const direction = to.clone().sub(from)
    const length = Math.max(direction.length(), 0.05)
    const rawSize0 = Number.isFinite(spec.size[0]) && spec.size[0] > 0 ? spec.size[0] : 0
    const radius = Math.max(rawSize0 / 2, length * 0.02)
    const headLength = Math.max(Math.min(length * 0.35, radius * 5), 0.01)
    const shaftLength = Math.max(length - headLength, 0.01)
    const shaft = new THREE.CylinderGeometry(radius, radius, shaftLength, 16)
    shaft.translate(0, shaftLength / 2, 0)
    const head = new THREE.ConeGeometry(radius * 2.4, headLength, 20)
    head.translate(0, length - headLength / 2, 0)
    const shaftNonIdx = shaft.toNonIndexed()
    const headNonIdx = head.toNonIndexed()
    shaft.dispose()
    head.dispose()
    const posA = shaftNonIdx.getAttribute('position')
    const posB = headNonIdx.getAttribute('position')
    const normA = shaftNonIdx.getAttribute('normal')
    const normB = headNonIdx.getAttribute('normal')
    const totalVerts = posA.count + posB.count
    const posArr = new Float32Array(totalVerts * 3)
    posArr.set(posA.array as Float32Array, 0)
    posArr.set(posB.array as Float32Array, posA.count * 3)
    const normArr = new Float32Array(totalVerts * 3)
    normArr.set(normA.array as Float32Array, 0)
    normArr.set(normB.array as Float32Array, normA.count * 3)
    const merged = new THREE.BufferGeometry()
    merged.setAttribute('position', new THREE.BufferAttribute(posArr, 3))
    merged.setAttribute('normal', new THREE.BufferAttribute(normArr, 3))
    merged.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(totalVerts * 2), 2))
    shaftNonIdx.dispose()
    headNonIdx.dispose()
    merged.computeBoundingBox()
    return merged
  }
  if (spec.shape === 'lathe') {
    const profile: Array<[number, number]> =
      spec.outline && spec.outline.length >= 2
        ? spec.outline
        : [
            [0.4, -0.5],
            [0.5, 0],
            [0.3, 0.5]
          ]
    return latheGeometry(profile)
  }
  if (spec.shape === 'extrude') {
    const outline: Array<[number, number]> =
      spec.outline && spec.outline.length >= 3
        ? spec.outline
        : [
            [-0.5, -0.5],
            [0.5, -0.5],
            [0, 0.5]
          ]
    return extrudedGeometry(outline, spec.size[2])
  }
  if (spec.shape === 'fan') {
    const w = Number.isFinite(spec.size[0]) && spec.size[0] > 0 ? spec.size[0] : 0
    const d = Number.isFinite(spec.size[2]) && spec.size[2] > 0 ? spec.size[2] : 0
    const h = Number.isFinite(spec.size[1]) && spec.size[1] > 0 ? spec.size[1] : 0
    const radius = Math.max(w, d, 0.1) / 2
    const thickness = Math.max(h, radius * 0.04)
    const hubRadius = radius * 0.22
    const hub = new THREE.CylinderGeometry(hubRadius, hubRadius, thickness * 1.6, 28)
    hub.computeBoundingBox()
    return hub
  }
  return solidGeometry(spec)
}

/**
 * Clones `geometry` and ensures it has clean `position`, `normal`, and `uv` attributes
 * (and no stale groups) so `three-bvh-csg` `Evaluator` never throws missing-attribute errors.
 */
export function normalizeGeometryForCsg(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const normalized = geometry.clone()
  normalized.clearGroups()

  const pos = normalized.getAttribute('position')
  if (!pos || pos.count === 0) {
    return normalized
  }

  const normal = normalized.getAttribute('normal')
  if (!normal || normal.count !== pos.count || normal.itemSize !== 3) {
    normalized.computeVertexNormals()
  }

  const uv = normalized.getAttribute('uv')
  if (!uv || uv.count !== pos.count || uv.itemSize !== 2) {
    normalized.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.count * 2), 2))
  }

  for (const attrName of Object.keys(normalized.attributes)) {
    if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
      normalized.deleteAttribute(attrName)
    }
  }

  return normalized
}

function buildCutoutGeometry(cutout: SceneCutout): THREE.BufferGeometry | null {
  if (!isFiniteVector3(cutout.size)) return null
  const [w, h, d] = cutout.size
  if (w <= 0 || h <= 0 || d <= 0) return null

  let geom: THREE.BufferGeometry
  switch (cutout.shape) {
    case 'box':
      geom = new THREE.BoxGeometry(w, h, d)
      break
    case 'sphere':
      geom = new THREE.SphereGeometry(0.5, 32, 20)
      geom.scale(w, h, d)
      break
    case 'cylinder':
      geom = new THREE.CylinderGeometry(0.5, 0.5, 1, 32)
      geom.scale(w, h, d)
      break
    case 'cone':
      geom = new THREE.ConeGeometry(0.5, 1, 32)
      geom.scale(w, h, d)
      break
    case 'capsule': {
      const minHorizontal = Math.min(w, d)
      const radius = minHorizontal / 2
      geom = new THREE.CapsuleGeometry(radius, Math.max(h - radius * 2, 0), 8, 24)
      if (minHorizontal > 0 && (w !== minHorizontal || d !== minHorizontal)) {
        geom.scale(w / minHorizontal, 1, d / minHorizontal)
      }
      break
    }
    case 'rounded-box':
      geom = buildRoundedBoxGeometry([w, h, d], null)
      break
    default:
      return null
  }
  const normalized = normalizeGeometryForCsg(geom)
  safeDisposeGeometry(geom)
  return normalized
}

function mapCsgOp(op: CsgOperation | undefined): CSGOperation | null {
  if (op === undefined || op === 'subtract') return SUBTRACTION
  if (op === 'union') return ADDITION
  if (op === 'intersect') return INTERSECTION
  return null
}

/**
 * Applies CSG boolean operations (`subtract`, `union`, `intersect`) to `baseGeometry` using `three-bvh-csg`.
 * Validates inputs, disposes intermediate geometries/BVH trees, and falls back gracefully on degenerate inputs.
 */
export function applyCsgCutouts(
  baseGeometry: THREE.BufferGeometry,
  baseMaterial: THREE.Material,
  cutouts: SceneCutout[]
): { geometry: THREE.BufferGeometry; materials: THREE.Material[] } {
  const basePos = baseGeometry.getAttribute('position')
  if (!basePos || basePos.count < 3 || !Array.isArray(cutouts) || cutouts.length === 0) {
    return { geometry: baseGeometry, materials: [baseMaterial] }
  }

  let activeGeometry = normalizeGeometryForCsg(baseGeometry)
  activeGeometry.computeBoundingBox()
  if (!activeGeometry.boundingBox || activeGeometry.boundingBox.isEmpty() || !isFiniteBoundingBox(activeGeometry.boundingBox)) {
    return { geometry: activeGeometry, materials: [baseMaterial] }
  }

  const evaluator = new Evaluator()
  evaluator.attributes = ['position', 'uv', 'normal']
  evaluator.useGroups = true

  let activeBrush = new Brush(activeGeometry, baseMaterial)
  activeBrush.updateMatrixWorld(true)

  for (const cutout of cutouts.slice(0, 8)) {
    if (!cutout || typeof cutout !== 'object') continue
    const csgOp = mapCsgOp(cutout.op)
    if (csgOp === null) continue
    if (!isFiniteVector3(cutout.position) || !isFiniteVector3(cutout.size)) continue
    if (cutout.size[0] <= 0 || cutout.size[1] <= 0 || cutout.size[2] <= 0) continue

    const rotation: [number, number, number] = isFiniteVector3(cutout.rotation) ? cutout.rotation : [0, 0, 0]
    const cutoutGeometry = buildCutoutGeometry(cutout)
    if (!cutoutGeometry) continue

    const hasCustomColor = typeof cutout.color === 'string' && cutout.color.trim().length > 0
    const cutoutMaterial = hasCustomColor ? cloneMaterialWithColor(baseMaterial, cutout.color!.trim()) : baseMaterial
    const createdExtraMaterial = cutoutMaterial !== baseMaterial

    const cutoutBrush = new Brush(cutoutGeometry, cutoutMaterial)
    cutoutBrush.position.set(cutout.position[0], cutout.position[1], cutout.position[2])
    cutoutBrush.rotation.set(
      THREE.MathUtils.degToRad(rotation[0]),
      THREE.MathUtils.degToRad(rotation[1]),
      THREE.MathUtils.degToRad(rotation[2])
    )
    cutoutBrush.updateMatrixWorld(true)

    let resultBrush: Brush | null = null
    try {
      resultBrush = evaluator.evaluate(activeBrush, cutoutBrush, csgOp)
      const resultPos = resultBrush.geometry.getAttribute('position')
      if (!resultPos || resultPos.count < 3) {
        throw new Error('CSG produced empty geometry')
      }
      resultBrush.geometry.computeBoundingBox()
      const bb = resultBrush.geometry.boundingBox
      if (!bb || bb.isEmpty() || !isFiniteBoundingBox(bb)) {
        throw new Error('CSG produced non-finite bounding box')
      }

      const resultMats = Array.isArray(resultBrush.material) ? resultBrush.material : [resultBrush.material]
      if (createdExtraMaterial && !resultMats.includes(cutoutMaterial)) {
        cutoutMaterial.dispose()
      }

      const previousGeometry = activeGeometry
      const previousBrush = activeBrush
      activeBrush = resultBrush
      activeGeometry = resultBrush.geometry
      previousBrush.disposeCacheData()
      safeDisposeGeometry(previousGeometry)
    } catch {
      if (resultBrush && resultBrush.geometry !== activeGeometry) {
        resultBrush.disposeCacheData()
        safeDisposeGeometry(resultBrush.geometry)
      }
      if (createdExtraMaterial) {
        const activeMats = Array.isArray(activeBrush.material) ? activeBrush.material : [activeBrush.material]
        if (!activeMats.includes(cutoutMaterial)) {
          cutoutMaterial.dispose()
        }
      }
    } finally {
      cutoutBrush.disposeCacheData()
      safeDisposeGeometry(cutoutGeometry)
    }
  }

  activeBrush.disposeCacheData()
  activeGeometry.computeBoundingBox()
  activeGeometry.computeBoundingSphere()

  const rawMaterials = Array.isArray(activeBrush.material) ? activeBrush.material : [activeBrush.material]
  const uniqueMaterials: THREE.Material[] = []
  for (const mat of rawMaterials) {
    if (mat && !uniqueMaterials.includes(mat)) {
      uniqueMaterials.push(mat)
    }
  }
  if (uniqueMaterials.length === 0) {
    uniqueMaterials.push(baseMaterial)
  }

  return { geometry: activeGeometry, materials: uniqueMaterials }
}

/** A hub and `blades` twisted blades around the y axis, `size` [diameter, thickness, diameter]: a fan, a compressor or turbine stage, a propeller. */
function fanRotor(size: [number, number, number], blades: number, material: THREE.Material): THREE.Group {
  const radius = Math.max(size[0], size[2]) / 2
  const thickness = Math.max(size[1], radius * 0.04)
  const hubRadius = radius * 0.22
  const bladeLength = radius - hubRadius
  const bladeWidth = Math.min(radius * 0.45, ((Math.PI * 2 * (hubRadius + bladeLength / 2)) / blades) * 0.8)
  const rotor = new THREE.Group()
  rotor.add(new THREE.Mesh(new THREE.CylinderGeometry(hubRadius, hubRadius, thickness * 1.6, 28), material))
  for (let index = 0; index < blades; index++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(bladeLength, thickness * 0.35, bladeWidth), material)
    blade.position.x = hubRadius + bladeLength / 2
    // Pitched like a real blade, so it reads as a fan and not a star.
    blade.rotation.x = THREE.MathUtils.degToRad(28)
    const arm = new THREE.Group()
    arm.rotation.y = (index / blades) * Math.PI * 2
    arm.add(blade)
    rotor.add(arm)
  }
  return rotor
}

function bakeScaleForSolid(shape: SceneObject['shape'], size: [number, number, number], geometry: THREE.BufferGeometry): void {
  const [width, height, depth] = size
  if (shape === 'capsule') {
    const minHoriz = Math.min(width, depth)
    if (minHoriz > 0) geometry.scale(width / minHoriz, 1, depth / minHoriz)
  } else if (shape === 'torus') {
    geometry.scale(width, height, depth / 0.2)
  } else if (shape !== 'rounded-box' && shape !== 'lathe' && shape !== 'extrude') {
    geometry.scale(width, height, depth)
  }
}

/** Builds a complete scene `BuiltPart` (holder, spinner, materials, bounds, anchor, label) without WebGL. */
export function buildScenePart(spec: SceneObject, key: string): BuiltPart {
  const finish: SceneFinish = spec.finish ?? 'default'
  const material = createPartMaterial(spec.color, spec.opacity, finish)
  const holder = new THREE.Group()
  let spinner: THREE.Object3D
  let materials: PartMaterial[] = [material]
  const hasCutouts = Array.isArray(spec.cutouts) && spec.cutouts.length > 0

  if (spec.shape === 'tube' && spec.points) {
    const curve = new THREE.CatmullRomCurve3(spec.points.map((point) => new THREE.Vector3(...point)))
    const geometry = new THREE.TubeGeometry(curve, Math.min(256, spec.points.length * 24), Math.max(spec.size[0] / 2, 0.01), 12, false)
    // Centred on its own middle, so it pops in from there rather than from the scene's origin.
    geometry.computeBoundingBox()
    const centre = geometry.boundingBox!.getCenter(new THREE.Vector3())
    geometry.translate(-centre.x, -centre.y, -centre.z)
    holder.position.copy(centre)
    spinner = new THREE.Mesh(geometry, material)
  } else if (spec.shape === 'arrow' && spec.points) {
    const [from, to] = spec.points.map((point) => new THREE.Vector3(...point)) as [THREE.Vector3, THREE.Vector3]
    const direction = to.clone().sub(from)
    const length = direction.length()
    const radius = Math.max(spec.size[0] / 2, length * 0.02)
    const headLength = Math.min(length * 0.35, radius * 5)
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length - headLength, 16), material)
    shaft.position.y = (length - headLength) / 2
    const head = new THREE.Mesh(new THREE.ConeGeometry(radius * 2.4, headLength, 20), material)
    head.position.y = length - headLength / 2
    spinner = new THREE.Group().add(shaft, head)
    // Grows out from where it starts, along its direction.
    holder.position.copy(from)
    holder.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize())
  } else if (spec.shape === 'fan' && spec.blades) {
    spinner = fanRotor(spec.size, spec.blades, material)
    holder.position.set(...spec.position)
    holder.rotation.set(...(spec.rotation.map((degrees) => THREE.MathUtils.degToRad(degrees)) as [number, number, number]))
  } else if ((spec.shape === 'lathe' || spec.shape === 'extrude') && spec.outline) {
    // Drawn at the size its profile or outline gives, not scaled to `size`.
    let geometry = spec.shape === 'lathe' ? latheGeometry(spec.outline) : extrudedGeometry(spec.outline, spec.size[2])
    material.side = THREE.DoubleSide
    let meshMaterial: THREE.Material | THREE.Material[] = material
    if (hasCutouts) {
      const csg = applyCsgCutouts(geometry, material, spec.cutouts!)
      if (csg.geometry !== geometry) safeDisposeGeometry(geometry)
      geometry = csg.geometry
      materials = csg.materials as PartMaterial[]
      for (const mat of materials) mat.side = THREE.DoubleSide
      meshMaterial = materials.length === 1 ? materials[0]! : materials
    }
    const mesh = new THREE.Mesh(geometry, meshMaterial)
    mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, EDGE_ANGLE_DEGREES), EDGE_MATERIAL))
    spinner = mesh
    holder.position.set(...spec.position)
    holder.rotation.set(...(spec.rotation.map((degrees) => THREE.MathUtils.degToRad(degrees)) as [number, number, number]))
  } else {
    const [width, height, depth] = spec.size
    let geometry = solidGeometry(spec)
    if (hasCutouts) {
      // Bake unit-primitive size before CSG so cutouts operate in clean un-distorted local units.
      bakeScaleForSolid(spec.shape, spec.size, geometry)
      const csg = applyCsgCutouts(geometry, material, spec.cutouts!)
      if (csg.geometry !== geometry) safeDisposeGeometry(geometry)
      geometry = csg.geometry
      materials = csg.materials as PartMaterial[]
      const meshMaterial = materials.length === 1 ? materials[0]! : materials
      const mesh = new THREE.Mesh(geometry, meshMaterial)
      mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, EDGE_ANGLE_DEGREES), EDGE_MATERIAL))
      spinner = mesh
    } else {
      const mesh = new THREE.Mesh(geometry, material)
      if (spec.shape === 'capsule') mesh.scale.set(width / Math.min(width, depth), 1, depth / Math.min(width, depth))
      else if (spec.shape === 'torus') mesh.scale.set(width, height, depth / 0.2)
      else if (spec.shape !== 'rounded-box') mesh.scale.set(width, height, depth)
      if (spec.shape !== 'sphere') mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, EDGE_ANGLE_DEGREES), EDGE_MATERIAL))
      spinner = mesh
    }
    holder.position.set(...spec.position)
    holder.rotation.set(...(spec.rotation.map((degrees) => THREE.MathUtils.degToRad(degrees)) as [number, number, number]))
  }

  addOutlines(spinner, material.transparent)
  holder.add(spinner)
  holder.updateMatrixWorld(true)
  const bounds = new THREE.Box3().setFromObject(holder)
  const anchor = new THREE.Vector3((bounds.min.x + bounds.max.x) / 2, bounds.max.y, (bounds.min.z + bounds.max.z) / 2)
  let label: HTMLElement | null = null
  if (spec.label && typeof document !== 'undefined') {
    label = document.createElement('div')
    label.className = 'scene-label'
    label.textContent = spec.label
    label.style.setProperty('--part-color', spec.color)
  }
  return { spec, key, holder, spinner, materials, label, bounds, anchor, shownAtMs: null }
}

/** Disposes geometries, BVH bounds trees, and both single and multi-material arrays on `object`. */
export function disposeObject(object: THREE.Object3D): void {
  const disposedMaterials = new Set<THREE.Material>()
  // A part's outline is drawn from the part's own geometry, so the same geometry can turn up twice.
  const disposedGeometries = new Set<THREE.BufferGeometry>()
  object.traverse((child) => {
    if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
      if (child.geometry && !disposedGeometries.has(child.geometry)) {
        disposedGeometries.add(child.geometry)
        safeDisposeGeometry(child.geometry)
      }
      const materials = Array.isArray(child.material) ? child.material : [child.material]
      for (const mat of materials) {
        if (mat && mat !== EDGE_MATERIAL && mat !== OUTLINE_MATERIAL && !disposedMaterials.has(mat)) {
          disposedMaterials.add(mat)
          mat.dispose()
        }
      }
    }
  })
}
