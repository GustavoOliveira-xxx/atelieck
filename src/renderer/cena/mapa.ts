import * as THREE from 'three'
import type { EntityType, GraphEdge, GraphNode } from '../../shared/types'
import type { Materials } from './materiais'

const SIZE: Record<EntityType, number> = { projeto: 0.34, nota: 0.22, tarefa: 0.2, arquivo: 0.2 }
const HEIGHT: Record<EntityType, number> = { projeto: 1.5, nota: 1, tarefa: 0.85, arquivo: 0.6 }

interface Point {
  x: number
  z: number
  node: GraphNode
}

export class MapField {
  readonly root = new THREE.Group()
  readonly heads = new THREE.Group()
  points = new Map<string, Point>()
  private threads = new THREE.Group()
  private edges: GraphEdge[] = []
  private selected: string | null = null
  private headMaterials: Record<EntityType, THREE.MeshStandardMaterial>
  private threadMaterial: THREE.MeshStandardMaterial
  private softMaterial: THREE.MeshBasicMaterial
  private activeMaterial: THREE.MeshStandardMaterial
  private shapes: Record<EntityType, THREE.BufferGeometry> = {
    projeto: new THREE.IcosahedronGeometry(1, 1), nota: new THREE.SphereGeometry(1, 20, 14), tarefa: new THREE.BoxGeometry(1.5, 1.5, 1.5), arquivo: new THREE.OctahedronGeometry(1.25)
  }

  constructor(private materials: Materials) {
    const make = (color: number, glow = 0.35) => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: glow, metalness: 0.5, roughness: 0.35 })
    this.headMaterials = { projeto: make(0xd79a26), nota: make(0x2fb9dc), tarefa: make(0xe8edf0, 0.15), arquivo: make(0x9d8cf0) }
    this.threadMaterial = new THREE.MeshStandardMaterial({ color: 0xd79a26, emissive: 0xb07712, emissiveIntensity: 0.6, metalness: 0.8, roughness: 0.4 })
    this.softMaterial = new THREE.MeshBasicMaterial({ color: 0x5b6872 })
    this.activeMaterial = new THREE.MeshStandardMaterial({ color: 0x2fd0f5, emissive: 0x2fd0f5, emissiveIntensity: 1.3 })
    this.root.add(this.threads, this.heads)
  }

  set(nodes: GraphNode[], edges: GraphEdge[]) {
    const before = this.points
    this.points = new Map()
    nodes.forEach((node, i) => {
      const old = before.get(node.id)
      const anchor = edges.map((edge) => (edge.from === node.id ? edge.to : edge.to === node.id ? edge.from : null)).map((id) => id && (this.points.get(id) ?? before.get(id))).find(Boolean) as Point | undefined
      const angle = i * 2.399
      const radius = anchor ? 1.4 : 0.6 + Math.sqrt(i) * 0.9
      this.points.set(node.id, { node, x: old?.x ?? (anchor?.x ?? 0) + Math.cos(angle) * radius, z: old?.z ?? (anchor?.z ?? 0) + Math.sin(angle) * radius })
    })
    this.edges = edges
    this.relax()
    this.draw()
  }

  private relax() {
    const points = [...this.points.values()]
    const ideal = points.length > 40 ? 1.5 : points.length > 14 ? 2.1 : 2.9
    for (let step = 0; step < 220; step++) {
      const heat = 0.22 * (1 - step / 220) + 0.01
      const push = new Map(points.map((point) => [point, [0, 0]]))
      for (let i = 0; i < points.length; i++)
        for (let j = i + 1; j < points.length; j++) {
          const [a, b] = [points[i], points[j]]
          const dx = a.x - b.x || 0.01 * (i - j)
          const dz = a.z - b.z || 0.01
          const distance = Math.max(0.2, Math.hypot(dx, dz))
          const force = (ideal * ideal) / (distance * distance) / 3
          push.get(a)![0] += (dx / distance) * force
          push.get(a)![1] += (dz / distance) * force
          push.get(b)![0] -= (dx / distance) * force
          push.get(b)![1] -= (dz / distance) * force
        }
      for (const edge of this.edges) {
        const [a, b] = [this.points.get(edge.from), this.points.get(edge.to)]
        if (!a || !b) continue
        const [dx, dz] = [b.x - a.x, b.z - a.z]
        const distance = Math.max(0.1, Math.hypot(dx, dz))
        const force = (distance - ideal) * 0.5
        push.get(a)![0] += (dx / distance) * force
        push.get(a)![1] += (dz / distance) * force
        push.get(b)![0] -= (dx / distance) * force
        push.get(b)![1] -= (dz / distance) * force
      }
      for (const point of points) {
        const [x, z] = push.get(point)!
        const length = Math.hypot(x, z) || 1
        const move = Math.min(length, 3) * heat
        point.x += (x / length) * move - point.x * 0.012
        point.z += (z / length) * move - point.z * 0.012
      }
    }
    const limit = Math.max(...points.map((point) => Math.hypot(point.x, point.z)), 1)
    if (limit > 7.2) for (const point of points) (point.x *= 7.2 / limit), (point.z *= 7.2 / limit)
  }

  select(id: string | null) {
    if (this.selected === id) return
    this.selected = id
    this.draw()
  }

  top(id: string, out = new THREE.Vector3()) {
    const point = this.points.get(id)
    if (!point) return null
    return this.root.localToWorld(out.set(point.x, HEIGHT[point.node.type], point.z))
  }

  private draw() {
    this.heads.clear()
    for (const child of this.threads.children) (child as THREE.Mesh).geometry.dispose()
    this.threads.clear()
    for (const [id, point] of this.points) {
      const { type } = point.node
      const group = new THREE.Group()
      group.position.set(point.x, 0, point.z)
      const active = id === this.selected
      const head = new THREE.Mesh(this.shapes[type], this.headMaterials[type])
      head.scale.setScalar(SIZE[type] * (active ? 1.25 : 1))
      head.position.y = HEIGHT[type]
      head.castShadow = true
      const stem = new THREE.Mesh(STEM, this.materials.gold)
      stem.scale.y = HEIGHT[type]
      group.add(head, stem)
      const ring = new THREE.Mesh(RING, active ? this.activeMaterial : this.materials.metal)
      ring.position.y = active ? HEIGHT[type] : 0.03
      ring.scale.setScalar(SIZE[type] * (active ? 1.9 : 1.2))
      group.add(ring)
      group.userData.node = id
      this.heads.add(group)
    }
    for (const edge of this.edges) {
      const [a, b] = [this.points.get(edge.from), this.points.get(edge.to)]
      if (!a || !b) continue
      const start = new THREE.Vector3(a.x, HEIGHT[a.node.type], a.z)
      const end = new THREE.Vector3(b.x, HEIGHT[b.node.type], b.z)
      const middle = start.clone().lerp(end, 0.5)
      middle.y += edge.structural ? 0.1 : 0.55
      const touching = this.selected && (edge.from === this.selected || edge.to === this.selected)
      const geometry = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(start, middle, end), 20, edge.structural ? 0.014 : 0.036, 6)
      this.threads.add(new THREE.Mesh(geometry, touching && !edge.structural ? this.activeMaterial : edge.structural ? this.softMaterial : this.threadMaterial))
    }
  }
}

const STEM = new THREE.CylinderGeometry(0.03, 0.05, 1, 8).translate(0, 0.5, 0)
const RING = new THREE.TorusGeometry(1, 0.09, 8, 28).rotateX(Math.PI / 2)
