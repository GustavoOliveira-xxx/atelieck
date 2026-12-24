import * as THREE from 'three'
import { cable, gauss, inset, limb, loft, Mesh, plate, type MaterialName, type Weight } from './malha'
import { paint, REGIONS, texture } from './textura'

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
type Side = 'E' | 'D'
const SIDES: [Side, number][] = [['E', 1], ['D', -1]]

const FINGERS: { base: [number, number, number]; tip: [number, number, number]; size: number; length: number }[] = [
  { base: [1.53, 2.98, 0.13], tip: [1.42, 2.72, 0.34], size: 0.05, length: 0.36 },
  { base: [1.72, 2.72, 0.13], tip: [1.83, 2.28, 0.24], size: 0.046, length: 0.5 },
  { base: [1.75, 2.7, 0.05], tip: [1.9, 2.24, 0.12], size: 0.048, length: 0.54 },
  { base: [1.76, 2.71, -0.03], tip: [1.92, 2.27, -0.01], size: 0.045, length: 0.5 },
  { base: [1.74, 2.75, -0.1], tip: [1.88, 2.38, -0.12], size: 0.04, length: 0.42 }
]

function fingerPoints(finger: (typeof FINGERS)[number], sign: number) {
  const base = V(...finger.base)
  const direction = V(...finger.tip).sub(base).normalize()
  const thumb = finger === FINGERS[0]
  const curl = thumb ? V(0.5, -0.5, 0.2) : V(-0.55, 0, 0.42)
  const at = (t: number) => base.clone().addScaledVector(direction, finger.length * t).addScaledVector(curl, finger.length * 0.55 * t * t)
  return [0, 0.36, 0.66, 1].map((t) => {
    const p = at(t)
    return V(p.x * sign, p.y, p.z)
  })
}

const HAIR_COLUMNS = 3
const HAIR_ROWS = 3

function hairCurve(across: number, down: number, reach = 1) {
  const angle = across * 0.95
  const root = V(Math.sin(angle) * 0.27, 6.08 - down * 0.42 - Math.abs(across) * 0.1, 0.16 - down * 0.46)
  const lift = Math.sin(Math.PI * (0.18 + down * 0.68))
  const tip = V(across * (0.92 - down * 0.12), 7.12 - down * 1.55 - Math.abs(across) * 0.42, -(0.5 + 1.0 * lift))
  tip.sub(root).multiplyScalar(reach).add(root)
  const a = root.clone().lerp(tip, 0.32).add(V(across * 0.12, 0.3 - down * 0.18, 0.1 - down * 0.08))
  const b = root.clone().lerp(tip, 0.7).add(V(across * 0.05, 0.2 - down * 0.06, 0.02))
  return [root, a, b, tip]
}

export function skeleton() {
  const names: string[] = []
  const world = new Map<string, THREE.Vector3>()
  const bones = new Map<string, THREE.Bone>()
  const add = (name: string, parent: string | null, position: THREE.Vector3) => {
    const bone = new THREE.Bone()
    bone.name = name
    const origin = parent ? world.get(parent)! : V(0, 0, 0)
    bone.position.copy(position).sub(origin)
    if (parent) bones.get(parent)!.add(bone)
    names.push(name)
    world.set(name, position.clone())
    bones.set(name, bone)
  }
  add('raiz', null, V(0, 0, 0))
  add('quadril', 'raiz', V(0, 3.1, 0))
  add('coluna', 'quadril', V(0, 3.55, 0))
  add('peito', 'coluna', V(0, 4.05, 0))
  add('pescoco', 'peito', V(0, 4.88, -0.04))
  add('cabeca', 'pescoco', V(0, 5.22, -0.02))
  add('olhoE', 'cabeca', V(0.142, 5.697, 0.2))
  add('olhoD', 'cabeca', V(-0.148, 5.697, 0.2))
  for (const [side, s] of SIDES) {
    add(`clavicula${side}`, 'peito', V(0.3 * s, 4.7, 0))
    add(`braco${side}`, `clavicula${side}`, V(0.72 * s, 4.66, 0))
    add(`antebraco${side}`, `braco${side}`, V(1.17 * s, 3.92, -0.03))
    add(`mao${side}`, `antebraco${side}`, V(1.58 * s, 3.14, 0.05))
    FINGERS.forEach((finger, i) => {
      const points = fingerPoints(finger, s)
      add(`dedo${i}a${side}`, `mao${side}`, points[0])
      add(`dedo${i}b${side}`, `dedo${i}a${side}`, points[1])
      add(`dedo${i}c${side}`, `dedo${i}b${side}`, points[2])
    })
    add(`coxa${side}`, 'quadril', V(0.27 * s, 2.98, 0))
    add(`canela${side}`, `coxa${side}`, V(0.42 * s, 1.8, 0.02))
    add(`pe${side}`, `canela${side}`, V(0.54 * s, 0.42, -0.04))
    add(`ponta${side}`, `pe${side}`, V(0.6 * s, 0.12, 0.36))
  }
  for (let c = 0; c < HAIR_COLUMNS; c++)
    for (let r = 0; r < HAIR_ROWS; r++) {
      const curve = new THREE.CatmullRomCurve3(hairCurve((c - 1) * 0.62, 0.12 + r * 0.38))
      for (let k = 0; k < 3; k++) add(`cabo${c}${r}${k}`, k ? `cabo${c}${r}${k - 1}` : 'cabeca', curve.getPoint(0.12 + k * 0.29))
    }
  return { names, bones, world, root: bones.get('raiz')! }
}

const FACE = 0.00155
const face = (x: number, y: number): [number, number] => [(x - 512) * FACE, 5.12 + (970 - y) * FACE]
const mirror = (points: [number, number][]) => points.map(([x, y]): [number, number] => [1024 - x, y]).reverse()

function headProfile(y: number): [number, number, number] {
  const rows: [number, number, number, number][] = [
    [5.42, 0.2, 0.24, 0.22], [5.52, 0.27, 0.32, 0.27], [5.62, 0.315, 0.35, 0.31], [5.75, 0.325, 0.36, 0.34], [5.88, 0.322, 0.355, 0.36],
    [6.0, 0.29, 0.31, 0.33], [6.1, 0.22, 0.22, 0.25], [6.16, 0.1, 0.1, 0.12]
  ]
  let i = 0
  while (i < rows.length - 2 && rows[i + 1][0] < y) i++
  const t = THREE.MathUtils.clamp((y - rows[i][0]) / (rows[i + 1][0] - rows[i][0]), 0, 1)
  const mix = (k: number) => rows[i][k] + (rows[i + 1][k] - rows[i][k]) * t
  return [mix(1), mix(2), mix(3)]
}

function faceDepth(x: number, y: number) {
  const [w, front] = headProfile(Math.max(5.62, Math.min(5.95, y)))
  const n = Math.min(0.98, Math.abs(x) / (w * 1.12))
  return front * Math.pow(1 - Math.pow(n, 2.5), 1 / 2.5)
}

function jawDepth(x: number) {
  return 0.42 - 2.3 * x * x
}

function build(mesh: Mesh) {
  const rows: [number, number, number, number][] = [
    [2.78, 0.1, 0.14, 0], [2.88, 0.27, 0.24, 0], [3.05, 0.4, 0.29, 0], [3.22, 0.42, 0.29, 0], [3.42, 0.37, 0.26, 0.01], [3.62, 0.34, 0.245, 0.02],
    [3.82, 0.37, 0.265, 0.02], [4.05, 0.49, 0.32, 0.01], [4.3, 0.62, 0.37, 0], [4.55, 0.7, 0.37, -0.01], [4.74, 0.68, 0.32, -0.03],
    [4.88, 0.47, 0.25, -0.05], [5.0, 0.23, 0.19, -0.05], [5.1, 0.16, 0.16, -0.05], [5.35, 0.15, 0.15, -0.05]
  ]
  const across = (y: number) => {
    let i = 0
    while (i < rows.length - 2 && rows[i + 1][0] < y) i++
    const t = (y - rows[i][0]) / (rows[i + 1][0] - rows[i][0])
    const s = t * t * (3 - 2 * t)
    return [1, 2, 3].map((k) => rows[i][k] + (rows[i + 1][k] - rows[i][k]) * s)
  }
  const spine = (p: THREE.Vector3): Weight => {
    const blend = (a: number, b: number) => THREE.MathUtils.smoothstep(p.y, a, b)
    const [low, mid, top] = [blend(3.3, 3.7), blend(3.75, 4.15), blend(4.8, 5.05)]
    const shoulder = THREE.MathUtils.smoothstep(Math.abs(p.x), 0.42, 0.66) * 0.55 * blend(4.3, 4.55) * (1 - top)
    const chest = mid * (1 - top)
    return [['quadril', 1 - low], ['coluna', low * (1 - mid)], ['peito', chest * (1 - shoulder)], [p.x > 0 ? 'claviculaE' : 'claviculaD', chest * shoulder], ['pescoco', top]]
  }
  mesh.add('corpo', loft({
    rows: 96, columns: 64, uv: REGIONS.torso, closeStart: true, closeEnd: true,
    at: (u, v) => {
      const y = 2.78 + v * 2.57
      const angle = u * Math.PI * 2 - Math.PI
      const [w, d, z] = across(y)
      const e = 2 / 2.35
      const shape = (n: number) => Math.sign(n) * Math.pow(Math.abs(n), e)
      const x = -shape(Math.sin(angle)) * w
      let depth = shape(Math.cos(angle)) * d
      const front = Math.max(0, Math.cos(angle))
      const back = Math.max(0, -Math.cos(angle))
      const m = Math.abs(x)
      depth += front * (0.12 * gauss(m, 0.27, 0.2) * gauss(y, 4.47, 0.2) - 0.05 * gauss(m, 0.3, 0.28) * gauss(y, 4.2, 0.05) - 0.045 * gauss(m, 0, 0.045) * gauss(y, 4.45, 0.3))
      if (y > 3.2 && y < 4.02) depth += front * gauss(m, 0, 0.28) * 0.028 * (Math.abs(Math.sin(((y - 3.2) / 0.82) * Math.PI * 5)) * 2 - 1)
      depth -= back * (0.13 * gauss(m, 0.2, 0.16) * gauss(y, 3.02, 0.17) + 0.05 * gauss(m, 0.34, 0.2) * gauss(y, 4.45, 0.24) - 0.04 * gauss(m, 0, 0.06) * gauss(y, 4.2, 0.8))
      return V(x, y, z + depth)
    }
  }), spine)

  for (let i = 0; i < 17; i++) {
    const y = 3.12 + i * 0.115
    const [, d, z] = across(y)
    const size = 0.05 + 0.018 * Math.sin((i / 16) * Math.PI)
    const block = new THREE.BoxGeometry(size * 1.9, 0.082, 0.07, 1, 1, 1)
    block.translate(0, y, z - d + 0.012)
    mesh.add(i % 4 === 2 ? 'ouro' : 'metal', block, spine)
  }

  const disc = (material: MaterialName, center: THREE.Vector3, normal: THREE.Vector3, radius: number, depth: number, weight: Weight, segments = 24) => {
    const geometry = new THREE.CylinderGeometry(radius * 0.86, radius, depth, segments, 1)
    geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), normal.clone().normalize()))
    geometry.translate(center.x, center.y, center.z)
    mesh.add(material, geometry, weight)
  }
  const lamp = (center: THREE.Vector3, normal: THREE.Vector3, radius: number, weight: Weight) => {
    const n = normal.clone().normalize()
    disc('metal', center, n, radius * 1.5, 0.05, weight)
    disc('ouro', center.clone().addScaledVector(n, 0.014), n, radius * 1.26, 0.05, weight)
    disc('energia', center.clone().addScaledVector(n, 0.03), n, radius, 0.05, weight)
  }
  lamp(V(0, 4.69, 0.31), V(0, 0.18, 1), 0.075, [['peito', 1]])
  lamp(V(0, 4.34, 0.35), V(0, 0, 1), 0.036, [['peito', 1]])
  const neckPlates: [number, number][] = [[-0.07, 4.98], [0.07, 4.98], [0, 5.06]]
  for (const [x, y] of neckPlates) {
    const bar = new THREE.CapsuleGeometry(0.018, 0.2, 3, 8)
    bar.translate(x, y - 0.06, 0.125)
    mesh.add(x ? 'ouro' : 'energia', bar, [['pescoco', 1]])
  }
  const pelvis: [number, number][] = [[-0.2, 3.24], [-0.08, 3.3], [0.08, 3.3], [0.2, 3.24], [0.1, 3.02], [0.055, 2.84], [-0.055, 2.84], [-0.1, 3.02]]
  mesh.add('ouro', plate(pelvis, 0.05, 0.016, (x) => 0.26 - x * x * 1.4), [['quadril', 1]])
  mesh.add('metal', plate(inset(pelvis, 0.045), 0.05, 0.012, (x) => 0.276 - x * x * 1.4), [['quadril', 1]])

  for (const [side, s] of SIDES) {
    const [shoulder, elbow, wrist] = [V(0.72 * s, 4.66, 0), V(1.17 * s, 3.92, -0.03), V(1.58 * s, 3.14, 0.05)]
    const upper = `braco${side}`
    const lower = `antebraco${side}`
    const hand = `mao${side}`
    mesh.add('corpo', loft({
      rows: 22, columns: 28, uv: REGIONS.painel,
      at: (u, v) => {
        const phi = Math.PI * (0.02 + v * 0.8)
        const angle = u * Math.PI * 2
        const p = V(Math.sin(phi) * Math.cos(angle) * 0.275, Math.cos(phi) * 0.29, Math.sin(phi) * Math.sin(angle) * 0.3)
        const ridge = v > 0.82 ? 0.92 : 1
        return p.multiplyScalar(ridge).applyEuler(new THREE.Euler(0, 0, -0.62 * s)).add(V(0.71 * s, 4.67, -0.01))
      }
    }), (p) => {
      const w = THREE.MathUtils.smoothstep(Math.abs(p.x), 0.56, 0.86)
      return [[`clavicula${side}`, 1 - w], [upper, w]]
    })
    lamp(V(0.965 * s, 4.74, 0), V(s, 0.32, 0), 0.075, [[upper, 0.8], [`clavicula${side}`, 0.2]])
    mesh.add('corpo', limb(shoulder.clone().lerp(elbow, 0.12), elbow, [[0, 0.17, 0.18], [0.35, 0.165, 0.175], [0.75, 0.125, 0.135], [1, 0.1, 0.1]], {
      uv: REGIONS.braco, bump: (angle, v) => 0.03 * Math.max(0, Math.cos(angle)) * gauss(v, 0.42, 0.24)
    }), [[upper, 1]])
    const joint = new THREE.SphereGeometry(0.115, 18, 12)
    joint.translate(elbow.x, elbow.y, elbow.z)
    mesh.add('metal', joint, [[upper, 0.5], [lower, 0.5]])
    const direction = wrist.clone().sub(elbow).normalize()
    for (const [t, r, material] of [[0.1, 0.142, 'metal'], [0.145, 0.15, 'energia'], [0.19, 0.152, 'metal']] as const) {
      const ring = new THREE.CylinderGeometry(r, r, 0.044, 26, 1)
      ring.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), direction))
      const c = elbow.clone().lerp(wrist, t)
      ring.translate(c.x, c.y, c.z)
      mesh.add(material, ring, [[lower, 1]])
    }
    const cap = new THREE.OctahedronGeometry(0.1, 1)
    cap.scale(0.9, 1.3, 0.55)
    cap.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), direction))
    cap.translate(elbow.x + 0.01 * s, elbow.y, elbow.z - 0.11)
    mesh.add('ouro', cap, [[upper, 0.5], [lower, 0.5]])
    mesh.add('corpo', limb(elbow.clone().lerp(wrist, 0.2), wrist, [[0, 0.135, 0.14], [0.22, 0.18, 0.18], [0.45, 0.165, 0.165], [0.8, 0.1, 0.105], [1, 0.088, 0.088]], { uv: REGIONS.antebraco }), [[lower, 1]])
    const cuff = new THREE.CylinderGeometry(0.108, 0.118, 0.1, 20, 1)
    cuff.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), direction))
    cuff.translate(wrist.x, wrist.y, wrist.z)
    mesh.add('ouro', cuff, [[lower, 0.6], [hand, 0.4]])

    const palmFrom = wrist.clone()
    const palmTo = V(1.75 * s, 2.7, 0.02)
    mesh.add('corpo', limb(palmFrom, palmTo, [[0, 0.085, 0.09], [0.35, 0.105, 0.15], [0.75, 0.095, 0.17], [1, 0.07, 0.145]], { uv: REGIONS.painel, rows: 12, columns: 20 }), [[hand, 1]])
    const back = V(1.68 * s, 2.94, 0.03).add(V(0.095 * s, 0.03, 0))
    lamp(back, V(s, 0.35, 0), 0.042, [[hand, 1]])
    lamp(V(1.62 * s, 2.9, 0.035).add(V(-0.07 * s, -0.02, 0)), V(-s, -0.35, 0), 0.05, [[hand, 1]])
    FINGERS.forEach((finger, i) => {
      const points = fingerPoints(finger, s)
      const names = ['a', 'b', 'c'].map((k) => `dedo${i}${k}${side}`)
      for (let k = 0; k < 2; k++) {
        const r = finger.size * (1 - k * 0.12)
        mesh.add('metal', limb(points[k], points[k + 1], [[0, r * 0.95, r * 0.95], [0.3, r * 1.08, r * 1.08], [0.8, r * 0.8, r * 0.8], [1, r * 0.72, r * 0.72]], { rows: 6, columns: 12 }), [[names[k], 1]])
        const knuckle = new THREE.SphereGeometry(r * 1.02, 12, 8)
        knuckle.translate(points[k].x, points[k].y, points[k].z)
        mesh.add(k ? 'ouro' : 'metal', knuckle, [[k ? names[k - 1] : hand, 0.5], [names[k], 0.5]])
      }
      const end = points[3].clone()
      const middle = points[2].clone().lerp(end, 0.5).add(V(0.03 * s, 0.0, -0.015))
      mesh.add('ouro', cable([points[2], middle, end], (t) => finger.size * 0.92 * Math.pow(1 - t, 0.7) + 0.003, 0, 1, 9, 10), [[names[2], 1]])
    })
    const spikes: [number, number, number, number][] = [[0.24, 0.5, -0.2, 0.42], [0.42, 0.35, 0.55, 0.3], [0.34, -0.5, 0.4, 0.26], [0.62, 0.2, -0.75, 0.24]]
    for (const [t, out, z, length] of spikes) {
      const start = elbow.clone().lerp(wrist, t)
      const away = V(out * s, 0.1, z).normalize()
      thorn(mesh, start.addScaledVector(away, 0.12), away, length, [[lower, 1]])
    }

    const [hip, knee, ankle] = [V(0.27 * s, 2.98, 0), V(0.42 * s, 1.8, 0.02), V(0.54 * s, 0.42, -0.04)]
    const [thigh, shin, foot, toe] = [`coxa${side}`, `canela${side}`, `pe${side}`, `ponta${side}`]
    mesh.add('corpo', limb(hip.clone().add(V(0, 0.08, 0)), knee.clone().add(V(0, 0.12, 0)), [[0, 0.2, 0.23], [0.18, 0.235, 0.255], [0.5, 0.215, 0.235], [0.85, 0.165, 0.18], [1, 0.14, 0.15]], {
      uv: REGIONS.coxa, rows: 30, columns: 30, bump: (angle, v) => 0.02 * gauss(Math.abs(angle), 0.5, 0.5) * gauss(v, 0.45, 0.3)
    }), (p) => {
      const w = THREE.MathUtils.smoothstep(p.y, 2.86, 3.06) * 0.5
      return [['quadril', w], [thigh, 1 - w]]
    })
    const kneeJoint = new THREE.CylinderGeometry(0.115, 0.115, 0.27, 20)
    kneeJoint.rotateZ(Math.PI / 2)
    kneeJoint.translate(knee.x, knee.y, knee.z - 0.03)
    mesh.add('metal', kneeJoint, [[thigh, 0.5], [shin, 0.5]])
    for (const o of [1, -1]) lamp(V(knee.x + 0.14 * o, knee.y, knee.z - 0.03), V(o, 0, 0), 0.048, [[thigh, 0.5], [shin, 0.5]])
    const guard: [number, number][] = [[-0.13, 0.17], [-0.09, 0.23], [0.09, 0.23], [0.13, 0.17], [0.125, -0.06], [0.07, -0.2], [-0.07, -0.2], [-0.125, -0.06]]
    const guardPlate = (points: [number, number][], depth: number, z: number, material: MaterialName) => {
      const geometry = plate(points, depth, 0.014, (x, y) => z - x * x * 2.4 - y * y * 0.5)
      geometry.translate(knee.x, knee.y, knee.z)
      mesh.add(material, geometry, [[shin, 0.55], [thigh, 0.45]])
    }
    guardPlate(guard, 0.05, 0.135, 'ouro')
    guardPlate([[-0.085, 0.06], [0.085, 0.06], [0.07, -0.02], [0, -0.05], [-0.07, -0.02]], 0.05, 0.152, 'metal')
    guardPlate([[-0.058, 0.045], [0.058, 0.045], [0.045, -0.006], [-0.045, -0.006]], 0.05, 0.165, 'energia')
    mesh.add('corpo', limb(knee.clone().add(V(0, -0.1, -0.01)), ankle.clone().add(V(0, 0.04, 0)), [[0, 0.135, 0.15], [0.25, 0.185, 0.21], [0.5, 0.165, 0.185], [0.8, 0.105, 0.115], [1, 0.1, 0.105]], {
      uv: REGIONS.canela, rows: 28, columns: 28, offset: (v) => V(0, 0, -0.05 * gauss(v, 0.3, 0.25))
    }), [[shin, 1]])
    for (const [y, o, z, length] of [[1.5, 1, -0.05, 0.46], [1.46, -1, -0.05, 0.4], [1.26, 1, -0.28, 0.32], [1.24, -1, -0.28, 0.28]] as const)
      thorn(mesh, V(knee.x + 0.02 * s + 0.15 * o, y, z), V(o, 0.02, z * 1.4).normalize(), length, [[shin, 1]])
    const collar = new THREE.CylinderGeometry(0.125, 0.15, 0.11, 22)
    collar.translate(ankle.x, ankle.y + 0.06, ankle.z)
    mesh.add('ouro', collar, [[shin, 0.6], [foot, 0.4]])
    for (const o of [1, -1]) lamp(V(ankle.x + 0.13 * o, ankle.y - 0.06, ankle.z), V(o, 0, 0), 0.05, [[foot, 1]])
    mesh.add('corpo', loft({
      rows: 18, columns: 22, uv: REGIONS.painel, closeStart: true, closeEnd: true,
      at: (u, v) => {
        const z = -0.24 + v * 0.66
        const angle = u * Math.PI * 2
        const w = 0.105 + 0.075 * THREE.MathUtils.smoothstep(v, 0.2, 0.95)
        const top = v < 0.35 ? 0.4 : 0.4 - (v - 0.35) * 0.4
        const height = Math.max(0.13, v < 0.08 ? 0.26 : top)
        const y = Math.max(0.02, height / 2 + (Math.sin(angle) * height) / 2)
        const pinch = 1 - 0.35 * Math.max(0, Math.sin(angle))
        return V(ankle.x + 0.05 * s * v + Math.cos(angle) * w * pinch, y, ankle.z + z)
      }
    }), (p) => {
      const w = THREE.MathUtils.smoothstep(p.z, 0.22, 0.4)
      return [[foot, 1 - w], [toe, w]]
    })
    for (let i = 0; i < 5; i++) {
      const x = ankle.x + 0.05 * s + (i - 2) * 0.078
      const reach = 0.24 - Math.abs(i - 2 + s * 0.8) * 0.02
      const start = V(x, 0.075, 0.3)
      const knuckle = V(x + (i - 2) * 0.012, 0.115, 0.3 + reach * 0.55)
      const end = V(x + (i - 2) * 0.02, 0.03, 0.3 + reach)
      mesh.add('metal', cable([start, knuckle, end], (t) => 0.045 - t * 0.008, 0, 0.8, 7, 10), [[toe, 1]])
      const claw = end.clone().add(V((i - 2) * 0.008, 0.012, -0.05))
      mesh.add('ouro', cable([claw, claw.clone().add(V(0, 0.022, 0.08)), claw.clone().add(V(0, -0.028, 0.17))], (t) => 0.04 * Math.pow(1 - t, 0.7) + 0.002, 0, 1, 7, 9), [[toe, 1]])
    }
  }
  for (const [side, s] of SIDES) {
    void side
    for (const [y, z] of [[3.86, 0.06], [3.74, -0.05], [3.3, 0.04], [3.18, -0.08]] as const) {
      const [w] = across(y)
      const start = V(w * 0.95 * s, y, z)
      mesh.add('metal', cable([start, start.clone().add(V(0.08 * s, 0.02, 0)), start.clone().add(V(0.12 * s, 0.1, 0))], (t) => 0.034 * (1 - t) + 0.006, 0, 1, 6, 8), spine)
    }
  }
  head(mesh)
  hair(mesh)
}

function thorn(mesh: Mesh, start: THREE.Vector3, away: THREE.Vector3, length: number, weight: Weight) {
  const points = [
    start.clone().addScaledVector(away, -0.06), start.clone().addScaledVector(away, length * 0.32).add(V(0, -0.01, 0)),
    start.clone().addScaledVector(away, length * 0.46).add(V(0, length * 0.36, 0)), start.clone().addScaledVector(away, length * 0.4).add(V(0, length * 0.95, 0))
  ]
  const radius = (t: number) => 0.042 - t * 0.018
  mesh.add('metal', cable(points, radius, 0, 0.8, 10, 8), weight)
  mesh.add('ouro', cable(points, (t) => radius(t) * 1.12, 0.76, 0.8, 1, 8), weight)
  mesh.add('energia', cable(points, (t) => radius(t) * 0.96, 0.8, 1, 3, 8), weight)
}

function head(mesh: Mesh) {
  const own: Weight = [['cabeca', 1]]
  mesh.add('corpo', loft({
    rows: 44, columns: 56, uv: REGIONS.cabeca, closeStart: true, closeEnd: true,
    at: (u, v) => {
      const y = 5.42 + v * 0.74
      const [w, front, back] = headProfile(y)
      const angle = u * Math.PI * 2 - Math.PI
      const e = 2 / 2.5
      const shape = (n: number) => Math.sign(n) * Math.pow(Math.abs(n), e)
      const c = Math.cos(angle)
      let z = shape(c) * (c > 0 ? front : back)
      const x = -shape(Math.sin(angle)) * w
      if (c > 0) for (const ex of [0.145, -0.148]) z -= 0.05 * gauss(x, ex, 0.1) * gauss(y, 5.697, 0.1) * c
      return V(x, y, z)
    }
  }), own)

  const outer = [[338, 682], [350, 805], [432, 950], [456, 968], [568, 968], [592, 950], [674, 805], [686, 682]].map(([x, y]) => face(x, y))
  const opening = [[372, 716], [386, 806], [444, 910], [462, 920], [562, 920], [580, 910], [638, 806], [652, 716], [600, 728], [512, 733], [424, 728]].map(([x, y]) => face(x, y))
  const jaw = subdividedPlate(outer, opening, 0.2, (x) => jawDepth(x) - 0.2)
  mesh.add('metal', jaw, own)
  const rim = (points: [number, number][], radius: number, closed: boolean) => {
    const curve = new THREE.CatmullRomCurve3(points.map(([x, y]) => V(x, y, jawDepth(x) + 0.006)), closed, 'catmullrom', 0.08)
    mesh.add('ouro', new THREE.TubeGeometry(curve, 90, radius, 6, closed), own)
  }
  rim(inset(opening, -0.012), 0.0075, true)
  for (const s of [1, -1]) {
    const side = loft({
      rows: 10, columns: 16, uv: REGIONS.liso, closeStart: true, closeEnd: true,
      at: (u, v) => {
        const angle = u * Math.PI * 2
        const center = V(0.262 * s, 5.57, -0.1).lerp(V(0.14 * s, 5.16, 0.2), v)
        const [a, b] = [0.035 + 0.012 * (1 - v), 0.15 * (1 - v * 0.45)]
        return center.add(V(Math.cos(angle) * a, Math.sin(angle) * 0.045, Math.sin(angle + 0.6) * b))
      }
    })
    mesh.add('corpo', side, own)
  }
  const throat = loft({
    rows: 8, columns: 24, uv: REGIONS.liso, closeStart: true, closeEnd: true,
    at: (u, v) => {
      const y = 5.17 + v * 0.36
      const angle = u * Math.PI * 2
      return V(Math.cos(angle) * (0.12 + v * 0.1), y, 0.06 + Math.sin(angle) * (0.15 + v * 0.02))
    }
  })
  mesh.add('corpo', throat, own)

  const columns = 8
  const upperEdge = (k: number) => 372 + (k / columns) * 280
  const smile = (x: number) => 818 - Math.pow(Math.abs(x - 512) / 140, 2) * 44
  const lowerLimit = (x: number) => Math.min(921, 921 - Math.max(0, Math.abs(x - 512) - 56) * 1.42)
  const tooth = (corners: [number, number][]) => {
    const points = corners.map(([x, y]) => face(x, y))
    const geometry = plate(points, 0.045, 0.011, (x) => jawDepth(x) - 0.085)
    mesh.add('dente', geometry, own)
  }
  for (let k = 0; k < columns; k++) {
    const [a, b] = [upperEdge(k) + 1.6, upperEdge(k + 1) - 1.6]
    const top = (x: number) => 712 + 14 * (1 - Math.pow(Math.abs(x - 512) / 150, 2))
    tooth([[a, top(a)], [a, smile(a) - 2], [(a + b) / 2, smile((a + b) / 2) - 1], [b, smile(b) - 2], [b, top(b)]])
    const narrow = (x: number) => 512 + (x - 512) * 0.62
    const [c, d] = [Math.max(388, a), Math.min(636, b)]
    if (d - c < 6) continue
    const [e, f] = [narrow(c) + 0.8, narrow(d) - 0.8]
    tooth([[c, smile(c) + 3], [e, lowerLimit(e)], [f, lowerLimit(f)], [d, smile(d) + 3], [(c + d) / 2, smile((c + d) / 2) + 4]])
  }

  const brow: [number, number][] = [[345, 282], [403, 308], [384, 388], [440, 455], [503, 548], [490, 573], [284, 480], [296, 408], [276, 362], [300, 318], [336, 336]]
  const crown: [number, number][] = [[462, 325], [562, 325], [560, 384], [614, 411], [586, 446], [512, 528], [438, 446], [410, 411], [464, 384]]
  const layer = (shape: [number, number][], lift: number) => {
    const points = shape.map(([x, y]) => face(x, y))
    const bend = (extra: number) => (x: number, y: number) => faceDepth(x, y) + extra - Math.max(0, y - 5.95) * 0.55
    mesh.add('ouro', plate(points, 0.03, 0.007, bend(lift)), own)
    mesh.add('metal', plate(inset(points, 0.016), 0.03, 0.006, bend(lift + 0.011)), own)
  }
  layer(crown, -0.004)
  layer(brow, 0.022)
  layer(mirror(brow), 0.022)
  for (const s of [1, -1])
    for (const [from, to] of [[[470, 540], [345, 462]], [[478, 530], [372, 430]]] as const) {
      const line = [from, to].map(([x, y]) => {
        const [px, py] = face(s > 0 ? 1024 - x : x, y)
        return V(px, py, faceDepth(px, py) + 0.069)
      })
      mesh.add('ouro', new THREE.TubeGeometry(new THREE.LineCurve3(line[0], line[1]), 2, 0.0055, 6), own)
    }

  const eye = (bone: string, cx: number, cy: number, z: number, style: 'claro' | 'escuro') => {
    const weight: Weight = [[bone, 1]]
    const ring = (radius: number, tube: number, material: MaterialName, lift: number, target: Weight) => {
      const geometry = new THREE.TorusGeometry(radius, tube, 10, 40)
      geometry.translate(cx, cy, z + lift)
      mesh.add(material, geometry, target)
    }
    const dome = (radius: number, depth: number, material: MaterialName, lift: number) => {
      const geometry = new THREE.SphereGeometry(radius, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2)
      geometry.rotateX(Math.PI / 2)
      geometry.scale(1, 1, depth / radius)
      geometry.translate(cx, cy, z + lift)
      mesh.add(material, geometry, weight)
    }
    const socket = new THREE.CylinderGeometry(0.124, 0.13, 0.1, 36)
    socket.rotateX(Math.PI / 2)
    socket.translate(cx, cy, z - 0.035)
    mesh.add('metal', socket, own)
    if (style === 'claro') {
      ring(0.108, 0.013, 'energia', 0.014, own)
      dome(0.096, 0.048, 'globo', 0.006)
      dome(0.036, 0.01, 'metal', 0.05)
      dome(0.028, 0.012, 'energia', 0.053)
      dome(0.012, 0.01, 'metal', 0.061)
    } else {
      ring(0.104, 0.011, 'ouro', 0.014, own)
      dome(0.092, 0.046, 'metal', 0.006)
      dome(0.056, 0.016, 'energia', 0.044)
      dome(0.019, 0.012, 'metal', 0.056)
    }
  }
  eye('olhoD', -0.148, 5.697, 0.318, 'claro')
  eye('olhoE', 0.142, 5.697, 0.318, 'escuro')
}

function subdividedPlate(outer: [number, number][], hole: [number, number][], depth: number, bend: (x: number) => number) {
  const dense = (points: [number, number][]) =>
    points.flatMap((p, i) => {
      const q = points[(i + 1) % points.length]
      const steps = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.03))
      return Array.from({ length: steps }, (_, k): [number, number] => [p[0] + ((q[0] - p[0]) * k) / steps, p[1] + ((q[1] - p[1]) * k) / steps])
    })
  return plate(dense(outer), depth, 0.012, bend, dense(hole))
}

function hair(mesh: Mesh) {
  let seed = 9
  const next = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const strands: { across: number; down: number; reach: number; style: number }[] = []
  const layers = 8
  for (let r = 0; r < layers; r++) {
    const count = r % 2 ? 9 : 10
    for (let c = 0; c < count; c++)
      strands.push({
        across: ((c + 0.5) / count) * 2 - 1 + (next() - 0.5) * 0.1, down: r / (layers - 1) + (next() - 0.5) * 0.06, reach: 0.82 + next() * 0.26, style: next()
      })
  }
  for (const strand of strands) {
    const down = THREE.MathUtils.clamp(strand.down, 0, 1)
    const points = hairCurve(strand.across, down, strand.reach)
    points[2].add(V((next() - 0.5) * 0.1, (next() - 0.5) * 0.1, (next() - 0.5) * 0.1))
    const column = THREE.MathUtils.clamp(Math.round(strand.across / 0.62) + 1, 0, HAIR_COLUMNS - 1)
    const row = THREE.MathUtils.clamp(Math.round((down - 0.12) / 0.38), 0, HAIR_ROWS - 1)
    const curve = new THREE.CatmullRomCurve3(points)
    const weight = (p: THREE.Vector3): Weight => {
      let best = 0
      let distance = Infinity
      for (let i = 0; i <= 20; i++) {
        const d = curve.getPoint(i / 20).distanceToSquared(p)
        if (d < distance) [best, distance] = [i / 20, d]
      }
      const at = [0.02, 0.18, 0.46, 0.75]
      const names = ['cabeca', ...[0, 1, 2].map((k) => `cabo${column}${row}${k}`)]
      for (let i = 0; i < 3; i++)
        if (best < at[i + 1]) {
          const t = THREE.MathUtils.clamp((best - at[i]) / (at[i + 1] - at[i]), 0, 1)
          return [[names[i], 1 - t], [names[i + 1], t]]
        }
      return [[names[3], 1]]
    }
    const thick = 0.036 + next() * 0.008
    const radius = (t: number) => thick * (1 - t * 0.42)
    const cut = [0, 0.2, 0.36, 0.52, 0.68, 0.86, 1]
    for (let i = 0; i < cut.length - 1; i++) {
      const last = i === cut.length - 2
      const golden = strand.style < 0.62 && (i === 1 || i === 2 || i === 3 || (i === 4 && strand.style < 0.25))
      const material: MaterialName = last ? 'energia' : golden ? 'ouro' : 'metal'
      const [from, to] = [cut[i] + (i ? 0.006 : 0), cut[i + 1] - 0.006]
      mesh.add(material, cable(points, (t) => radius(t) * (last ? 0.92 : 1), from, to, last ? 2 : 4, 7), weight)
      if (!last) mesh.add('metal', cable(points, (t) => radius(t) * 0.78, to - 0.004, cut[i + 1] + 0.012, 1, 7), weight)
    }
  }
}

type Pose = Record<string, [number, number, number]>

function clip(name: string, keys: { at: number; pose: Pose; hip?: [number, number, number] }[], bones: Map<string, THREE.Bone>) {
  const tracks: THREE.KeyframeTrack[] = []
  const used = new Set(keys.flatMap((key) => Object.keys(key.pose)))
  const times = keys.map((key) => key.at)
  const euler = new THREE.Euler()
  for (const bone of used) {
    if (!bones.has(bone)) throw new Error(`Osso ausente no clipe: ${bone}`)
    let last: [number, number, number] = [0, 0, 0]
    const values = keys.flatMap((key) => {
      last = key.pose[bone] ?? last
      const [x, y, z] = last.map((angle) => (angle * Math.PI) / 180)
      return new THREE.Quaternion().setFromEuler(euler.set(x, y, z, 'YXZ')).toArray()
    })
    tracks.push(new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, times, values))
  }
  const rest = bones.get('quadril')!.position
  if (keys.some((key) => key.hip))
    tracks.push(new THREE.VectorKeyframeTrack('quadril.position', times, keys.flatMap((key) => [rest.x + (key.hip?.[0] ?? 0), rest.y + (key.hip?.[1] ?? 0), rest.z + (key.hip?.[2] ?? 0)])))
  return new THREE.AnimationClip(name, times[times.length - 1], tracks)
}

function fingers(side: Side, amount: number, skip: number[] = []): Pose {
  const s = side === 'E' ? 1 : -1
  const pose: Pose = {}
  for (let i = 0; i < 5; i++) {
    const a = skip.includes(i) ? -8 : amount * (1 - Math.abs(i - 2) * 0.06)
    pose[`dedo${i}a${side}`] = i ? [0, 0, -a * s] : [-a * 0.4, 0, a * 0.5 * s]
    pose[`dedo${i}b${side}`] = i ? [0, 0, -a * 1.2 * s] : [-a * 0.4, 0, a * 0.5 * s]
    pose[`dedo${i}c${side}`] = i ? [0, 0, -a * 0.8 * s] : [-a * 0.3, 0, a * 0.3 * s]
  }
  return pose
}

function stand(weight: number): Pose {
  return {
    quadril: [0, weight * 5, weight * 3], coluna: [2, -weight * 4, -weight * 3], peito: [3, -weight * 4, -weight * 2], pescoco: [-2, weight * 2, weight * 1.5],
    cabeca: [2, weight * 7, weight * 3],
    coxaE: [weight > 0 ? -2 : -9, 0, -weight * 3], canelaE: [weight > 0 ? 3 : 15, 0, 0], peE: [weight > 0 ? -1 : -6, 0, 0],
    coxaD: [weight < 0 ? -2 : -9, 0, -weight * 3], canelaD: [weight < 0 ? 3 : 15, 0, 0], peD: [weight < 0 ? -1 : -6, 0, 0],
    bracoE: [4, 0, -12], antebracoE: [-26, 8, -6], maoE: [0, 0, -4], bracoD: [4, 0, 12], antebracoD: [-26, -8, 6], maoD: [0, 0, 4],
    ...fingers('E', 8), ...fingers('D', 8)
  }
}

function clips(bones: Map<string, THREE.Bone>) {
  const a = stand(1)
  const b = stand(-1)
  const breathe: Pose = { coluna: [4, -4, -3], peito: [0, -5, -2], cabeca: [4, 4, 5], claviculaE: [0, 0, 3], claviculaD: [0, 0, -3] }
  const right = (upper: [number, number, number], lower: [number, number, number], hand: [number, number, number] = [0, 0, 4]): Pose => ({ bracoD: upper, antebracoD: lower, maoD: hand })
  const left = (upper: [number, number, number], lower: [number, number, number], hand: [number, number, number] = [0, 0, -4]): Pose => ({ bracoE: upper, antebracoE: lower, maoE: hand })
  return [
    clip('repousoA', [
      { at: 0, pose: { ...a, claviculaE: [0, 0, 0], claviculaD: [0, 0, 0] }, hip: [0.07, -0.02, 0] },
      { at: 1.5, pose: { ...a, ...breathe, ...fingers('E', 16) }, hip: [0.075, -0.012, 0] },
      { at: 3, pose: { ...a, claviculaE: [0, 0, 0], claviculaD: [0, 0, 0], cabeca: [1, 10, 1], ...fingers('D', 20), ...fingers('E', 6) }, hip: [0.07, -0.022, 0] },
      { at: 4.6, pose: { ...a, ...breathe, cabeca: [3, 2, 4], ...fingers('D', 10) }, hip: [0.072, -0.012, 0] },
      { at: 6, pose: { ...a, claviculaE: [0, 0, 0], claviculaD: [0, 0, 0] }, hip: [0.07, -0.02, 0] }
    ], bones),
    clip('repousoB', [
      { at: 0, pose: { ...b, claviculaE: [0, 0, 0], claviculaD: [0, 0, 0] }, hip: [-0.07, -0.02, 0] },
      { at: 1.8, pose: { ...b, ...breathe, peito: [0, 5, 2], cabeca: [-3, -14, -6], ...left([-8, 0, -8], [-52, 14, -10]), ...fingers('E', 24) }, hip: [-0.075, -0.012, 0] },
      { at: 3.4, pose: { ...b, claviculaE: [0, 0, 0], claviculaD: [0, 0, 0], cabeca: [4, -4, -8], ...left([-10, 0, -8], [-60, 14, -12]), ...fingers('E', 4) }, hip: [-0.07, -0.022, 0] },
      { at: 5.2, pose: { ...b, ...breathe, ...fingers('E', 14) }, hip: [-0.072, -0.012, 0] },
      { at: 7, pose: { ...b, claviculaE: [0, 0, 0], claviculaD: [0, 0, 0] }, hip: [-0.07, -0.02, 0] }
    ], bones),
    clip('apontar', [
      { at: 0, pose: a, hip: [0.07, -0.02, 0] },
      { at: 0.16, pose: { ...a, cabeca: [0, -18, 0], olhoE: [0, -16, 0], olhoD: [0, -16, 0], peito: [4, 5, -2] }, hip: [0.08, -0.035, 0] },
      { at: 0.46, pose: { ...a, cabeca: [-2, -26, -3], peito: [1, -16, 2], coluna: [1, -8, -1], ...right([-58, -10, -26], [-14, 0, 4], [0, 0, 0]), ...fingers('D', 52, [0, 1]) }, hip: [0.02, -0.01, 0.03] },
      { at: 1.05, pose: { ...a, cabeca: [-2, -22, -3], peito: [1, -13, 2], coluna: [1, -7, -1], ...right([-55, -10, -24], [-17, 0, 4], [0, 0, 0]), ...fingers('D', 50, [0, 1]) }, hip: [0.03, -0.012, 0.02] },
      { at: 1.6, pose: { ...a, olhoE: [0, 0, 0], olhoD: [0, 0, 0] }, hip: [0.07, -0.02, 0] }
    ], bones),
    clip('concluir', [
      { at: 0, pose: a, hip: [0.07, -0.02, 0] },
      { at: 0.24, pose: { ...a, ...right([-34, 0, 16], [-88, -14, 6], [-10, 0, 0]), ...fingers('D', -10), cabeca: [14, -10, 0], peito: [6, -8, 0] }, hip: [0.05, -0.05, 0] },
      { at: 0.5, pose: { ...a, ...right([-40, 0, 14], [-98, -14, 6], [-6, 0, 0]), ...fingers('D', 66), cabeca: [16, -10, 0], peito: [8, -6, 0] }, hip: [0.05, -0.06, 0] },
      { at: 0.86, pose: { ...a, ...right([-76, -6, 4], [-24, 0, 4], [0, 0, 0]), ...fingers('D', -12), cabeca: [-6, -8, 4], peito: [-3, -12, 0] }, hip: [0.02, 0.01, 0.03] },
      { at: 1.7, pose: a, hip: [0.07, -0.02, 0] }
    ], bones),
    clip('sugerir', [
      { at: 0, pose: a, hip: [0.07, -0.02, 0] },
      { at: 0.5, pose: { ...a, quadril: [0, -14, 2], coluna: [3, -10, -2], peito: [4, -12, 0], cabeca: [4, -18, 8], ...right([-28, -14, -12], [-44, -20, 0], [-20, 0, -18]), ...fingers('D', -6) }, hip: [-0.02, -0.03, 0.02] },
      { at: 1.7, pose: { ...a, quadril: [0, -13, 2], coluna: [3, -9, -2], peito: [3, -11, 0], cabeca: [7, -14, 11], ...right([-25, -14, -12], [-47, -20, 0], [-22, 0, -20]), ...fingers('D', 2) }, hip: [-0.02, -0.028, 0.02] },
      { at: 2.4, pose: a, hip: [0.07, -0.02, 0] }
    ], bones),
    clip('registrar', [
      { at: 0, pose: a, hip: [0.07, -0.02, 0] },
      { at: 0.45, pose: { ...a, cabeca: [12, -8, 12], peito: [5, -6, 0], ...right([-72, 0, 0], [-58, -8, 0], [-34, 0, 0]), ...fingers('D', -14) }, hip: [0.04, -0.02, 0.02] },
      { at: 0.78, pose: { ...a, cabeca: [16, -6, 9], peito: [10, -8, 0], coluna: [7, -5, -2], ...right([-66, 0, 2], [-20, -4, 0], [-62, 0, 0]), ...fingers('D', -16) }, hip: [0.02, -0.06, 0.08] },
      { at: 1.2, pose: { ...a, cabeca: [15, -6, 10], peito: [10, -8, 0], coluna: [7, -5, -2], ...right([-65, 0, 2], [-21, -4, 0], [-62, 0, 0]), ...fingers('D', -14) }, hip: [0.02, -0.058, 0.08] },
      { at: 2, pose: a, hip: [0.07, -0.02, 0] }
    ], bones),
    clip('acompanhar', [
      { at: 0, pose: { ...a, cabeca: [9, -12, 9], peito: [5, -7, 0] }, hip: [0.07, -0.02, 0] },
      { at: 2, pose: { ...a, cabeca: [11, -8, 11], peito: [3, -7, 0], ...fingers('D', 14) }, hip: [0.07, -0.012, 0] },
      { at: 4, pose: { ...a, cabeca: [9, -12, 9], peito: [5, -7, 0], ...fingers('D', 8) }, hip: [0.07, -0.02, 0] }
    ], bones)
  ]
}

export function createCharacter() {
  const rig = skeleton()
  const mesh = new Mesh(rig.names)
  build(mesh)
  const maps = paint()
  const surface = texture(maps.surface)
  const materials: Record<MaterialName, THREE.MeshStandardMaterial> = {
    corpo: new THREE.MeshStandardMaterial({
      map: texture(maps.color, true), metalnessMap: surface, roughnessMap: surface, metalness: 1, roughness: 1, normalMap: texture(maps.normal),
      emissiveMap: texture(maps.glow, true), emissive: 0xffffff, emissiveIntensity: 1
    }),
    ouro: new THREE.MeshStandardMaterial({ color: 0xc98f22, metalness: 1, roughness: 0.34 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x1b1e22, metalness: 0.75, roughness: 0.42 }),
    energia: new THREE.MeshStandardMaterial({ color: 0x0a5a78, metalness: 0, roughness: 0.35, emissive: 0x12b4e6, emissiveIntensity: 0.95 }),
    dente: new THREE.MeshStandardMaterial({ color: 0xe9ebe6, metalness: 0, roughness: 0.38 }),
    globo: new THREE.MeshStandardMaterial({ color: 0xf6f9fa, metalness: 0, roughness: 0.22 })
  }
  const group = new THREE.Group()
  group.name = 'WarloCKs'
  group.add(rig.root)
  rig.root.updateMatrixWorld(true)
  const bones = new THREE.Skeleton(rig.names.map((name) => rig.bones.get(name)!))
  let triangles = 0
  for (const [name, bucket] of mesh.buckets) {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(bucket.position, 3))
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(bucket.normal, 3))
    if (name === 'corpo') geometry.setAttribute('uv', new THREE.Float32BufferAttribute(bucket.uv, 2))
    geometry.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(bucket.joints, 4))
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(bucket.weights, 4))
    geometry.setIndex(bucket.index)
    triangles += bucket.index.length / 3
    const material = materials[name]
    material.name = name
    const skinned = new THREE.SkinnedMesh(geometry, material)
    skinned.name = `malha_${name}`
    skinned.bind(bones, new THREE.Matrix4())
    skinned.frustumCulled = false
    group.add(skinned)
  }
  return { group, clips: clips(rig.bones), triangles, bones: rig.names.length }
}

