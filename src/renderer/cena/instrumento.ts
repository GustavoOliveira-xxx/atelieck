import * as THREE from 'three'
import type { Project } from '../../shared/types'
import { coverTexture } from './capas'
import type { Materials } from './materiais'

export const CENTER = new THREE.Vector3(0, 4.4, -2.8)
export const RING = 7.3
export const DOCK = new THREE.Vector3(-1.95, 4.35, 1.15)

export interface Target {
  to: string
  id?: string
  label: string
}

function band(radius: number, width: number, depth: number, arc = Math.PI * 2) {
  const c = Math.min(width, depth) * 0.22
  const [r, R, d] = [radius - width / 2, radius + width / 2, depth / 2]
  const profile = [[r + c, -d], [R - c, -d], [R, -d + c], [R, d - c], [R - c, d], [r + c, d], [r, d - c], [r, -d + c], [r + c, -d]].map(([x, y]) => new THREE.Vector2(x, y))
  const geometry = new THREE.LatheGeometry(profile, 144, 0, arc)
  geometry.rotateX(Math.PI / 2)
  return geometry
}

function face(radius: number, width: number, lift: number) {
  const segments = 180
  const geometry = new THREE.RingGeometry(radius - width / 2, radius + width / 2, segments, 1)
  const uv = geometry.getAttribute('uv')
  for (let i = 0; i <= segments; i++) {
    uv.setXY(i, (i / segments) * 2, 1)
    uv.setXY(i + segments + 1, (i / segments) * 2, 0)
  }
  geometry.translate(0, 0, lift)
  return geometry
}

export class Plaque {
  readonly group = new THREE.Group()
  readonly blades: THREE.Group[] = []
  readonly rim: THREE.Mesh
  readonly rimMaterial: THREE.MeshStandardMaterial
  private coverMaterial: THREE.MeshStandardMaterial
  private key = ''
  private hidden: THREE.Object3D[] = []
  angle = 0
  open = 0
  dock = 0
  press = 0

  constructor(
    public project: Project,
    materials: Materials,
    private changed: () => void
  ) {
    const { frame, core, half, hinge } = PLAQUE
    this.rimMaterial = materials.gold.clone()
    this.rim = new THREE.Mesh(frame, this.rimMaterial)
    const body = new THREE.Mesh(core, materials.dark)
    const inside = new THREE.Mesh(PLAQUE.inside, materials.engraved)
    const light = new THREE.Mesh(PLAQUE.light, materials.energy)
    this.group.add(this.rim, body, inside, light)
    this.hidden.push(body, inside, light)
    this.coverMaterial = new THREE.MeshStandardMaterial({ metalness: 0.25, roughness: 0.5 })
    for (const side of [-1, 1]) {
      const pivot = new THREE.Group()
      pivot.position.set(side * 0.7, 0, 0.1)
      const blade = new THREE.Mesh(half[side < 0 ? 0 : 1], [materials.metal, this.coverMaterial])
      blade.position.x = -side * 0.35
      const pin = new THREE.Mesh(hinge, materials.gold)
      pivot.add(blade, pin)
      this.hidden.push(pin)
      this.group.add(pivot)
      this.blades.push(pivot)
    }
    this.update(project)
  }

  update(project: Project) {
    this.project = project
    this.group.userData.target = { to: 'projeto', id: project.id, label: project.name } satisfies Target
    const key = JSON.stringify([project.name, project.cover])
    if (key === this.key) return
    this.key = key
    this.coverMaterial.map?.dispose()
    this.coverMaterial.map = coverTexture(project, this.changed)
    this.coverMaterial.emissive.set(0xffffff)
    this.coverMaterial.emissiveMap = this.coverMaterial.map
    this.coverMaterial.emissiveIntensity = 0.42
    this.coverMaterial.needsUpdate = true
  }

  pose() {
    for (const object of this.hidden) object.visible = this.dock > 0 || this.open > 0
    this.blades[0].rotation.y = -this.open * 1.9
    this.blades[1].rotation.y = this.open * 1.9
  }

  dispose() {
    this.coverMaterial.map?.dispose()
    this.coverMaterial.dispose()
    this.rimMaterial.dispose()
    this.group.removeFromParent()
  }
}

function halfGeometry(side: 0 | 1) {
  const geometry = new THREE.BoxGeometry(0.7, 1.76, 0.05)
  const uv = geometry.getAttribute('uv')
  for (let i = 16; i < 20; i++) uv.setX(i, uv.getX(i) / 2 + side * 0.5)
  geometry.clearGroups()
  geometry.addGroup(0, 24, 0)
  geometry.addGroup(24, 6, 1)
  geometry.addGroup(30, 6, 0)
  return geometry
}

function framed(w: number, h: number, thickness: number, depth: number) {
  const shape = new THREE.Shape()
  const c = 0.16
  const corners = (a: number, b: number, k: number): [number, number][] => [[-a + k, -b], [a - k, -b], [a, -b + k], [a, b - k], [a - k, b], [-a + k, b], [-a, b - k], [-a, -b + k]]
  shape.setFromPoints(corners(w / 2 + thickness, h / 2 + thickness, c).map(([x, y]) => new THREE.Vector2(x, y)))
  shape.holes.push(new THREE.Path(corners(w / 2, h / 2, c - thickness * 0.586).map(([x, y]) => new THREE.Vector2(x, y))))
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 1 })
}

const PLAQUE = {
  frame: framed(1.42, 1.78, 0.075, 0.12),
  core: new THREE.BoxGeometry(1.44, 1.8, 0.08),
  inside: new THREE.PlaneGeometry(1.3, 0.24).translate(0, -0.6, 0.045),
  light: new THREE.TorusGeometry(0.34, 0.018, 8, 40).translate(0, 0.16, 0.05),
  half: [halfGeometry(0), halfGeometry(1)],
  hinge: new THREE.CylinderGeometry(0.035, 0.035, 1.6, 10)
}

export class Instrument {
  readonly root = new THREE.Group()
  readonly outer = new THREE.Group()
  readonly middle = new THREE.Group()
  readonly gyro: THREE.Group[] = []
  readonly arm = new THREE.Group()
  readonly drum = new THREE.Group()
  readonly drumWheel = new THREE.Group()
  readonly blade = new THREE.Group()
  readonly rails = new THREE.Group()
  readonly cars: THREE.Group[] = []
  readonly lens = new THREE.Group()
  readonly shutter = new THREE.Group()
  readonly shutters: THREE.Mesh[] = []
  readonly table = new THREE.Group()
  readonly horizon = new THREE.Group()
  readonly bracket: THREE.Mesh[] = []
  readonly plaques = new Map<string, Plaque>()
  readonly targets: THREE.Object3D[] = []
  readonly stylus = new THREE.Group()
  ringAngle = 0
  lensAngle = 1.1

  constructor(private materials: Materials, private changed: () => void) {
    this.build()
  }

  private mesh(geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D, position?: [number, number, number]) {
    const mesh = new THREE.Mesh(geometry, material)
    if (position) mesh.position.set(...position)
    mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }

  private target(object: THREE.Object3D, target: Target) {
    object.userData.target = target
    this.targets.push(object)
  }

  private build() {
    const { metal, dark, gold, engraved, energy, glass, paper, plate } = this.materials
    this.outer.position.copy(CENTER)
    this.middle.position.copy(CENTER)
    this.root.add(this.outer, this.middle)
    this.mesh(band(RING, 0.62, 0.34), metal, this.outer)
    this.mesh(face(RING, 0.5, 0.176), engraved, this.outer)
    this.mesh(band(RING + 0.36, 0.07, 0.42), gold, this.outer)
    this.mesh(band(RING - 0.36, 0.07, 0.42), gold, this.outer)
    const studs = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.075, 0.09, 0.12, 6).rotateX(Math.PI / 2), gold, 48)
    const matrix = new THREE.Matrix4()
    for (let i = 0; i < 48; i++) studs.setMatrixAt(i, matrix.makeTranslation(Math.cos((i / 48) * Math.PI * 2) * RING, Math.sin((i / 48) * Math.PI * 2) * RING, 0.2))
    this.outer.add(studs)
    this.mesh(band(5.7, 0.4, 0.26), dark, this.middle)
    this.mesh(face(5.7, 0.34, 0.136), engraved, this.middle)
    this.mesh(band(5.94, 0.05, 0.3), gold, this.middle)
    for (const [radius, x, y, material] of [[4.75, 0.34, 0.3, metal], [4.35, -0.46, 0.32, gold], [3.95, 0.18, -0.56, metal]] as const) {
      const ring = new THREE.Group()
      ring.position.copy(CENTER)
      ring.rotation.set(x, y, 0)
      this.mesh(band(radius, 0.16, 0.24), material, ring)
      if (material === metal) this.mesh(face(radius, 0.13, 0.125), engraved, ring)
      for (const s of [1, -1]) this.mesh(new THREE.SphereGeometry(0.17, 16, 12), s > 0 ? energy : gold, ring, [radius * s, 0, 0])
      this.gyro.push(ring)
      this.root.add(ring)
    }

    this.arm.position.copy(CENTER).add(new THREE.Vector3(0, 0, 0.42))
    const needle = new THREE.Shape([[-0.05, -2.6], [0.05, -2.6], [0.1, 0], [0.04, 5.9], [0, 6.5], [-0.04, 5.9], [-0.1, 0]].map(([x, y]) => new THREE.Vector2(x, y)))
    this.mesh(new THREE.ExtrudeGeometry(needle, { depth: 0.05, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 1 }), gold, this.arm)
    this.mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.24, 32).rotateX(Math.PI / 2), metal, this.arm)
    this.mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.3, 24).rotateX(Math.PI / 2), energy, this.arm)
    this.mesh(new THREE.TorusGeometry(0.24, 0.05, 8, 24), gold, this.arm, [0, -2.7, 0.03])
    this.arm.rotation.z = 0.72
    this.root.add(this.arm)

    const base = new THREE.Group()
    this.mesh(new THREE.CylinderGeometry(3.3, 3.5, 0.3, 72), dark, base, [0, -0.16, 0])
    this.mesh(band(3.05, 0.42, 0.06).rotateX(Math.PI / 2), metal, base, [0, 0.02, 0])
    const mark = this.mesh(face(3.05, 0.36, 0), engraved, base, [0, 0.056, 0])
    mark.rotation.x = -Math.PI / 2
    this.mesh(new THREE.TorusGeometry(3.42, 0.035, 8, 96).rotateX(Math.PI / 2), gold, base, [0, 0, 0])
    this.mesh(new THREE.TorusGeometry(1.5, 0.018, 6, 72).rotateX(Math.PI / 2), energy, base, [0, 0.01, 0])
    for (const s of [1, -1]) {
      const post = this.mesh(new THREE.CylinderGeometry(0.16, 0.3, 7.6, 12), metal, base, [s * 6.9, 0.4, -2.8])
      post.rotation.z = s * 0.1
      this.mesh(new THREE.TorusGeometry(0.44, 0.09, 10, 28), gold, base, [s * 7.3, 4.4, -2.8])
    }
    this.mesh(new THREE.TorusGeometry(9.6, 0.1, 8, 120).rotateX(Math.PI / 2), metal, base, [0, -3.4, -2.8])
    this.root.add(base)

    this.horizon.position.set(0, 3.2, -0.25)
    const horizon = this.mesh(band(1.95, 0.24, 0.12, Math.PI * 1.42), metal, this.horizon)
    horizon.rotation.x = Math.PI / 2
    horizon.rotation.z = -Math.PI * 0.71
    const trim = this.mesh(band(2.08, 0.04, 0.16, Math.PI * 1.42), gold, this.horizon)
    trim.rotation.copy(horizon.rotation)
    for (const angle of [-2.5, -0.64, -1.57]) {
      const strut = this.mesh(new THREE.CylinderGeometry(0.05, 0.08, 3.2, 10), metal, this.horizon, [Math.cos(angle) * 1.95, -1.6, Math.sin(angle) * 1.95])
      strut.castShadow = true
    }
    this.root.add(this.horizon)

    this.drum.position.set(-7.4, 1.9, 2.9)
    this.drum.rotation.y = 0.5
    const leaf = new THREE.BoxGeometry(2.1, 1.02, 0.035).translate(0, 1.15, 0)
    const leaves = new THREE.InstancedMesh(leaf, paper, 34)
    const stripes = new THREE.InstancedMesh(new THREE.BoxGeometry(1.6, 0.03, 0.042).translate(0, 1.42, 0), gold, 34)
    for (let i = 0; i < 34; i++) {
      matrix.makeRotationX((i / 34) * Math.PI * 2)
      leaves.setMatrixAt(i, matrix)
      stripes.setMatrixAt(i, matrix)
    }
    this.drumWheel.add(leaves, stripes)
    this.mesh(new THREE.CylinderGeometry(0.62, 0.62, 2.2, 32).rotateZ(Math.PI / 2), dark, this.drumWheel)
    for (const s of [1, -1]) {
      this.mesh(new THREE.CylinderGeometry(0.8, 0.8, 0.09, 40).rotateZ(Math.PI / 2), gold, this.drumWheel, [s * 1.15, 0, 0])
      this.mesh(new THREE.BoxGeometry(0.12, 2.3, 0.34), metal, this.drum, [s * 1.34, -1.05, 0])
      this.mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.16, 20).rotateZ(Math.PI / 2), energy, this.drum, [s * 1.4, 0, 0])
    }
    this.mesh(new THREE.BoxGeometry(3.2, 0.16, 1.7), metal, this.drum, [0, -2.2, 0])
    this.mesh(new THREE.BoxGeometry(3.28, 0.04, 1.78), gold, this.drum, [0, -2.1, 0])
    this.mesh(new THREE.BoxGeometry(2.1, 1.02, 0.04), plate, this.blade)
    this.mesh(framed(2.04, 0.96, 0.05, 0.03).translate(0, 0, 0.005), gold, this.blade)
    for (let i = 0; i < 4; i++) this.mesh(new THREE.BoxGeometry(1.5 - i * 0.22, 0.035, 0.01), i ? gold : energy, this.blade, [-0.2 + i * -0.11, 0.26 - i * 0.16, 0.05])
    this.drum.add(this.drumWheel, this.blade)
    this.root.add(this.drum)
    this.target(this.drum, { to: 'notas', label: 'Notas' })

    this.rails.position.set(7.3, 1.2, 2.7)
    this.rails.rotation.y = -0.48
    this.root.add(this.rails)
    this.setStages(3)
    this.target(this.rails, { to: 'tarefas', label: 'Tarefas' })

    this.mesh(new THREE.TorusGeometry(0.98, 0.11, 14, 56), metal, this.lens)
    this.mesh(new THREE.TorusGeometry(0.98, 0.045, 10, 56), gold, this.lens, [0, 0, 0.1])
    const bulge = new THREE.SphereGeometry(1.9, 40, 12, 0, Math.PI * 2, 0, 0.53).rotateX(Math.PI / 2).translate(0, 0, -1.62)
    this.mesh(bulge, glass, this.lens)
    for (let i = 0; i < 4; i++) {
      const angle = Math.PI / 4 + (i * Math.PI) / 2
      const claw = this.mesh(new THREE.ConeGeometry(0.1, 0.42, 4), gold, this.lens, [Math.cos(angle) * 0.92, Math.sin(angle) * 0.92, 0.13])
      claw.rotation.z = angle + Math.PI / 2
    }
    this.mesh(new THREE.BoxGeometry(0.5, 0.34, 0.5), metal, this.lens, [0, -1.18, -0.1])
    for (const s of [1, -1]) this.mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.62, 14).rotateX(Math.PI / 2), gold, this.lens, [s * 0.2, -1.3, -0.1])
    this.root.add(this.lens)
    this.target(this.lens, { to: 'busca', label: 'Busca' })

    this.shutter.position.set(4.6, 7.4, 0.6)
    this.shutter.rotation.set(0.05, -0.3, 0)
    this.mesh(framed(3, 1.9, 0.12, 0.16), metal, this.shutter)
    this.mesh(framed(2.96, 1.86, 0.03, 0.2), gold, this.shutter)
    this.mesh(new THREE.PlaneGeometry(2.96, 1.86), dark, this.shutter, [0, 0, 0.01])
    for (const [side, w, h] of [['e', 1.5, 1.86], ['d', 1.5, 1.86], ['c', 2.96, 0.95], ['b', 2.96, 0.95]] as const) {
      const shape = side === 'e' || side === 'd' ? [[-w / 2, -h / 2], [w / 2 - 0.2, -h / 2], [w / 2, 0], [w / 2 - 0.2, h / 2], [-w / 2, h / 2]] : [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2 - 0.7, h / 2], [-w / 2 + 0.7, h / 2]]
      const geometry = new THREE.ExtrudeGeometry(new THREE.Shape(shape.map(([x, y]) => new THREE.Vector2(x, y))), { depth: 0.03, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 1 })
      if (side === 'd' || side === 'c') geometry.rotateZ(Math.PI)
      const mesh = this.mesh(geometry, plate, this.shutter)
      mesh.userData.side = side
      if (side === 'e' || side === 'd') for (const y of [-0.62, 0.62]) this.mesh(new THREE.BoxGeometry(0.9, 0.03, 0.02), y > 0 ? gold : energy, mesh, [side === 'e' ? -0.1 : 0.1, y, 0.045])
      this.shutters.push(mesh)
    }
    this.root.add(this.shutter)
    this.target(this.shutter, { to: 'navegador', label: 'Navegador' })

    this.table.position.set(0, 0.2, -17)
    this.mesh(new THREE.CylinderGeometry(8.2, 8.4, 0.24, 120), dark, this.table, [0, -0.15, 0])
    for (const radius of [8.1, 5.6, 3]) {
      const ring = this.mesh(face(radius, radius > 8 ? 0.5 : 0.26, 0), engraved, this.table, [0, 0.0, 0])
      ring.rotation.x = -Math.PI / 2
    }
    this.mesh(new THREE.TorusGeometry(8.4, 0.06, 8, 120).rotateX(Math.PI / 2), gold, this.table)
    this.root.add(this.table)
    const pin = new THREE.Group()
    this.mesh(new THREE.ConeGeometry(0.12, 0.9, 12).rotateX(Math.PI).translate(0, 0.45, 0), gold, pin)
    this.mesh(new THREE.SphereGeometry(0.26, 20, 14).translate(0, 1.05, 0), energy, pin)
    this.mesh(new THREE.TorusGeometry(0.34, 0.03, 8, 28).rotateX(Math.PI / 2).translate(0, 1.05, 0), gold, pin)
    pin.position.set(2.75, 0, 1.6)
    this.root.add(pin)
    this.target(pin, { to: 'mapa', label: 'Mapa' })

    for (let i = 0; i < 2; i++) this.bracket.push(this.mesh(new THREE.CylinderGeometry(0.055, 0.075, 1, 12).rotateX(Math.PI / 2), i ? gold : metal, this.root))

    this.mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.5, 10), metal, this.stylus, [0, 0.25, 0])
    const joint = new THREE.Group()
    joint.position.y = 0.5
    joint.rotation.z = 0.35
    this.mesh(new THREE.SphereGeometry(0.06, 12, 10), gold, joint)
    this.mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.42, 10), gold, joint, [0, 0.21, 0])
    this.mesh(new THREE.ConeGeometry(0.03, 0.2, 10), energy, joint, [0, 0.52, 0])
    this.stylus.add(joint)
    this.stylus.visible = false
  }

  setStages(count: number) {
    const total = THREE.MathUtils.clamp(count, 2, 6)
    if (this.cars.length === total) return
    const { metal, gold, energy, dark } = this.materials
    this.rails.clear()
    this.cars.length = 0
    this.mesh(new THREE.BoxGeometry(4.5, 0.14, total * 0.72 + 0.3), dark, this.rails, [0, -0.35, 0])
    for (let i = 0; i < total; i++) {
      const z = (i - (total - 1) / 2) * 0.72
      this.mesh(new THREE.BoxGeometry(4.3, 0.09, 0.07), gold, this.rails, [0, -0.18, z - 0.13])
      this.mesh(new THREE.BoxGeometry(4.3, 0.09, 0.07), gold, this.rails, [0, -0.18, z + 0.13])
      for (let k = 0; k < 5; k++) this.mesh(new THREE.TorusGeometry(0.1, 0.02, 6, 20).rotateX(Math.PI / 2), k === 4 ? energy : metal, this.rails, [-1.8 + k * 0.9, -0.24, z])
      const car = new THREE.Group()
      this.mesh(new THREE.BoxGeometry(0.62, 0.2, 0.44), metal, car, [0, 0.1, 0])
      this.mesh(new THREE.BoxGeometry(0.5, 0.05, 0.34), gold, car, [0, 0.22, 0])
      this.mesh(new THREE.BoxGeometry(0.34, 0.03, 0.06), energy, car, [0, 0.255, 0])
      for (const x of [-0.2, 0.2]) this.mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.5, 14).rotateX(Math.PI / 2), dark, car, [x, -0.04, 0])
      car.position.set(-1.8 + (i / Math.max(1, total - 1)) * 2.7, 0, z)
      car.userData.goal = car.position.x
      this.rails.add(car)
      this.cars.push(car)
    }
    for (const x of [-1.9, 1.9]) this.mesh(new THREE.CylinderGeometry(0.1, 0.16, 1.4, 10), metal, this.rails, [x, -1.1, 0])
  }

  setProjects(projects: Project[]) {
    const shown = projects.slice(0, 72)
    const ids = new Set(shown.map((project) => project.id))
    for (const [id, plaque] of this.plaques)
      if (!ids.has(id)) {
        plaque.dispose()
        this.plaques.delete(id)
      }
    const order = [...shown].sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name))
    const slots = Math.max(order.length, 10)
    order.forEach((project, i) => {
      let plaque = this.plaques.get(project.id)
      if (!plaque) {
        plaque = new Plaque(project, this.materials, this.changed)
        this.plaques.set(project.id, plaque)
        this.root.add(plaque.group)
      } else plaque.update(project)
      plaque.angle = Math.PI * 0.75 - (i / slots) * Math.PI * 2
    })
  }

  slot(plaque: Plaque, out = new THREE.Vector3()) {
    const angle = plaque.angle + this.ringAngle
    return out.set(CENTER.x + Math.cos(angle) * RING, CENTER.y + Math.sin(angle) * RING, CENTER.z + 0.55)
  }

  place(delta: number, selected: string | null, still: boolean) {
    const ease = still ? 1 : 1 - Math.exp(-delta * 9)
    const size = Math.min(1, 15 / Math.max(15, this.plaques.size)) * 1.02
    let extended: { from: THREE.Vector3; to: THREE.Vector3; amount: number } | null = null
    for (const [id, plaque] of this.plaques) {
      const active = id === selected
      plaque.dock += ((active ? 1 : 0) - plaque.dock) * ease
      if (!active && plaque.dock < 0.002) plaque.dock = 0
      plaque.press += (0 - plaque.press) * ease
      const from = this.slot(plaque)
      const amount = plaque.dock
      const position = from.clone().lerp(DOCK, amount)
      position.z += Math.sin(amount * Math.PI) * 1.6 - plaque.press * 0.18
      plaque.group.position.copy(position)
      plaque.group.rotation.set(0, amount * 0.42, 0)
      plaque.group.scale.setScalar(size + (0.84 - size) * amount)
      plaque.pose()
      if (amount > 0.01) extended = { from, to: position, amount }
    }
    const [first, second] = this.bracket
    first.visible = second.visible = !!extended
    if (extended) {
      const elbow = extended.from.clone().lerp(extended.to, 0.55).add(new THREE.Vector3(-0.9, -0.5, -1.3).multiplyScalar(extended.amount))
      const stretch = (bar: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3) => {
        bar.position.copy(a).lerp(b, 0.5)
        bar.lookAt(b)
        bar.scale.set(1, 1, a.distanceTo(b))
      }
      const back = extended.to.clone().add(new THREE.Vector3(0, 0, -0.1))
      stretch(first, extended.from.clone().add(new THREE.Vector3(0, 0, -0.35)), elbow)
      stretch(second, elbow, back)
    }
  }
}
