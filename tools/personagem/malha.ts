import * as THREE from 'three'

export type Weight = [string, number][]
export type Region = [number, number, number, number]
export type MaterialName = 'corpo' | 'ouro' | 'metal' | 'energia' | 'dente' | 'globo'

interface Bucket {
  position: number[]
  normal: number[]
  uv: number[]
  joints: number[]
  weights: number[]
  index: number[]
}

export const ATLAS = 2048

export class Mesh {
  readonly buckets = new Map<MaterialName, Bucket>()

  constructor(private bones: string[]) {}

  private bucket(name: MaterialName) {
    let bucket = this.buckets.get(name)
    if (!bucket) this.buckets.set(name, (bucket = { position: [], normal: [], uv: [], joints: [], weights: [], index: [] }))
    return bucket
  }

  add(material: MaterialName, geometry: THREE.BufferGeometry, weight: Weight | ((point: THREE.Vector3) => Weight)) {
    const bucket = this.bucket(material)
    const position = geometry.getAttribute('position')
    if (!geometry.getAttribute('normal')) geometry.computeVertexNormals()
    const normal = geometry.getAttribute('normal')
    const uv = geometry.getAttribute('uv')
    const base = bucket.position.length / 3
    const point = new THREE.Vector3()
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i)
      bucket.position.push(point.x, point.y, point.z)
      bucket.normal.push(normal.getX(i), normal.getY(i), normal.getZ(i))
      bucket.uv.push(uv?.getX(i) ?? 0, uv?.getY(i) ?? 0)
      const list = (typeof weight === 'function' ? weight(point) : weight).filter(([, w]) => w > 0.001).sort((a, b) => b[1] - a[1]).slice(0, 4)
      const total = list.reduce((sum, [, w]) => sum + w, 0)
      for (let k = 0; k < 4; k++) {
        const item = list[k]
        const bone = item ? this.bones.indexOf(item[0]) : 0
        if (bone < 0) throw new Error(`Osso ausente: ${item![0]}`)
        bucket.joints.push(bone)
        bucket.weights.push(item ? item[1] / total : 0)
      }
    }
    if (geometry.index) for (let i = 0; i < geometry.index.count; i++) bucket.index.push(base + geometry.index.getX(i))
    else for (let i = 0; i < position.count; i++) bucket.index.push(base + i)
  }
}

export function region([x, y, w, h]: Region, u: number, v: number): [number, number] {
  const pad = 6
  return [(x + pad + u * (w - 2 * pad)) / ATLAS, (y + pad + (1 - v) * (h - 2 * pad)) / ATLAS]
}

export function loft(options: {
  rows: number
  columns: number
  at: (u: number, v: number) => THREE.Vector3
  uv?: Region
  closeStart?: boolean
  closeEnd?: boolean
}) {
  const { rows, columns, at, uv } = options
  const position: number[] = []
  const coords: number[] = []
  const index: number[] = []
  for (let r = 0; r <= rows; r++)
    for (let c = 0; c <= columns; c++) {
      const u = c / columns
      const v = r / rows
      const p = at(c === columns ? 0 : u, v)
      position.push(p.x, p.y, p.z)
      coords.push(...(uv ? region(uv, u, v) : [u, v]))
    }
  const stride = columns + 1
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < columns; c++) {
      const a = r * stride + c
      index.push(a, a + 1, a + stride, a + 1, a + stride + 1, a + stride)
    }
  const cap = (row: number, flip: boolean) => {
    const center = new THREE.Vector3()
    for (let c = 0; c < columns; c++) center.add(at(c / columns, row / rows))
    center.divideScalar(columns)
    const id = position.length / 3
    position.push(center.x, center.y, center.z)
    coords.push(...(uv ? region(uv, 0.5, row / rows) : [0.5, 0.5]))
    for (let c = 0; c < columns; c++) {
      const a = row * stride + c
      if (flip) index.push(id, a + 1, a)
      else index.push(id, a, a + 1)
    }
  }
  if (options.closeStart) cap(0, true)
  if (options.closeEnd) cap(rows, false)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(coords, 2))
  let volume = 0
  const corner = (i: number) => new THREE.Vector3(position[i * 3], position[i * 3 + 1], position[i * 3 + 2])
  for (let i = 0; i < index.length; i += 3) volume += corner(index[i]).dot(corner(index[i + 1]).cross(corner(index[i + 2])))
  if (volume < 0) for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]]
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  const normal = geometry.getAttribute('normal')
  const sum = new THREE.Vector3()
  for (let r = 0; r <= rows; r++) {
    const a = r * stride
    const b = a + columns
    sum.set(normal.getX(a) + normal.getX(b), normal.getY(a) + normal.getY(b), normal.getZ(a) + normal.getZ(b)).normalize()
    normal.setXYZ(a, sum.x, sum.y, sum.z)
    normal.setXYZ(b, sum.x, sum.y, sum.z)
  }
  return geometry
}

export function frame(from: THREE.Vector3, to: THREE.Vector3, front = new THREE.Vector3(0, 0, 1)) {
  const axis = to.clone().sub(from).normalize()
  const forward = front.clone().addScaledVector(axis, -front.dot(axis)).normalize()
  const side = new THREE.Vector3().crossVectors(axis, forward).normalize()
  return { axis, forward, side }
}

export function limb(
  from: THREE.Vector3, to: THREE.Vector3, profile: [number, number, number][],
  options: { uv?: Region; rows?: number; columns?: number; bump?: (angle: number, v: number) => number; offset?: (v: number) => THREE.Vector3; front?: THREE.Vector3 } = {}
) {
  const { forward, side } = frame(from, to, options.front)
  return loft({
    rows: options.rows ?? 20, columns: options.columns ?? 24, uv: options.uv, closeStart: true, closeEnd: true,
    at: (u, v) => {
      const angle = u * Math.PI * 2 - Math.PI
      const [w, d] = sample(profile, v)
      const extra = options.bump?.(angle, v) ?? 0
      const p = from.clone().lerp(to, v).addScaledVector(side, -Math.sin(angle) * (w + extra)).addScaledVector(forward, Math.cos(angle) * (d + extra))
      return options.offset ? p.add(options.offset(v)) : p
    }
  })
}

export function sample(profile: [number, number, number][], v: number): [number, number] {
  let i = 0
  while (i < profile.length - 2 && profile[i + 1][0] < v) i++
  const [a, b] = [profile[i], profile[i + 1]]
  const t = THREE.MathUtils.clamp((v - a[0]) / (b[0] - a[0]), 0, 1)
  const s = t * t * (3 - 2 * t)
  return [a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s]
}

export function gauss(x: number, center: number, width: number) {
  return Math.exp(-(((x - center) / width) ** 2))
}

export function cable(points: THREE.Vector3[], radius: (t: number) => number, from: number, to: number, rows: number, columns = 7) {
  const curve = new THREE.CatmullRomCurve3(points)
  const reference = Math.abs(curve.getTangent(0.5).x) > 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0)
  return loft({
    rows, columns, closeStart: true, closeEnd: true,
    at: (u, v) => {
      const t = from + (to - from) * v
      const tangent = curve.getTangent(t)
      const a = reference.clone().addScaledVector(tangent, -reference.dot(tangent)).normalize()
      const b = new THREE.Vector3().crossVectors(tangent, a)
      const angle = u * Math.PI * 2
      return curve.getPoint(t).addScaledVector(a, Math.cos(angle) * radius(t)).addScaledVector(b, Math.sin(angle) * radius(t))
    }
  })
}

export function plate(points: [number, number][], depth: number, bevel: number, bend: (x: number, y: number) => number, hole?: [number, number][]) {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)))
  if (hole) shape.holes.push(new THREE.Path(hole.map(([x, y]) => new THREE.Vector2(x, y))))
  const raw = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, bevelOffset: -bevel, steps: 1 })
  const position = raw.getAttribute('position')
  for (let i = 0; i < position.count; i++) position.setZ(i, position.getZ(i) + bend(position.getX(i), position.getY(i)))
  raw.computeVertexNormals()
  return raw
}

export function inset(points: [number, number][], amount: number): [number, number][] {
  const area = points.reduce((sum, [x, y], i) => {
    const [nx, ny] = points[(i + 1) % points.length]
    return sum + x * ny - nx * y
  }, 0)
  const sign = area > 0 ? 1 : -1
  return points.map((point, i) => {
    const before = points[(i + points.length - 1) % points.length]
    const after = points[(i + 1) % points.length]
    const a = new THREE.Vector2(point[0] - before[0], point[1] - before[1]).normalize()
    const b = new THREE.Vector2(after[0] - point[0], after[1] - point[1]).normalize()
    const na = new THREE.Vector2(-a.y, a.x).multiplyScalar(sign)
    const nb = new THREE.Vector2(-b.y, b.x).multiplyScalar(sign)
    const miter = na.clone().add(nb).normalize()
    const scale = Math.min(2.2, 1 / Math.max(0.3, miter.dot(na)))
    return [point[0] + miter.x * amount * scale, point[1] + miter.y * amount * scale]
  })
}
