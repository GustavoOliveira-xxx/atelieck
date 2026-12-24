import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { Settings } from '../../shared/types'

export type Gesture = 'apontar' | 'concluir' | 'sugerir' | 'registrar'
type Side = 'E' | 'D'

interface Reach {
  side: Side
  target: () => THREE.Vector3
  weight: number
  goal: number
}

interface Chain {
  bones: THREE.Bone[]
  rest: THREE.Quaternion[]
  angle: THREE.Vector2
  speed: THREE.Vector2
  phase: number
}

const FINISH: Record<Settings['characterFinish'], { body: number; metal: number; rough: number }> = {
  original: { body: 0xffffff, metal: 0x1b1e22, rough: 1 },
  aco: { body: 0xd4e2ee, metal: 0x59626b, rough: 0.8 },
  obsidiana: { body: 0x8d8699, metal: 0x0c0a12, rough: 0.55 }
}

export class Character {
  readonly root = new THREE.Group()
  private mixer!: THREE.AnimationMixer
  private actions = new Map<string, THREE.AnimationAction>()
  private bones = new Map<string, THREE.Bone>()
  private materials = new Map<string, THREE.MeshStandardMaterial>()
  private chains: Chain[] = []
  private idle = 'repousoA'
  private idleTimer = 0
  private gesture: { name: Gesture; time: number; length: number } | null = null
  private point: { target: THREE.Vector3; time: number; side: Side } | null = null
  private stampTarget: THREE.Vector3 | null = null
  private rest: { target: () => THREE.Vector3; weight: number; active: boolean } | null = null
  private headRotation = new THREE.Quaternion()
  private gaze = 0
  private gazeGoal = 0
  private following = false
  mode: Settings['characterMotion'] = 'completa'
  ready = false

  async load(url: string) {
    const model = await new GLTFLoader().loadAsync(url)
    this.root.add(model.scene)
    model.scene.traverse((node) => {
      if ((node as THREE.Bone).isBone) this.bones.set(node.name, node as THREE.Bone)
      const mesh = node as THREE.SkinnedMesh
      if (mesh.isMesh) {
        mesh.castShadow = true
        mesh.frustumCulled = false
        const material = mesh.material as THREE.MeshStandardMaterial
        this.materials.set(material.name, material)
      }
    })
    this.mixer = new THREE.AnimationMixer(model.scene)
    for (const clip of model.animations) {
      const action = this.mixer.clipAction(clip)
      if (!['repousoA', 'repousoB', 'acompanhar'].includes(clip.name)) {
        action.setLoop(THREE.LoopOnce, 1)
        action.clampWhenFinished = true
      }
      this.actions.set(clip.name, action)
    }
    for (let c = 0; c < 3; c++)
      for (let r = 0; r < 3; r++) {
        const bones = [0, 1, 2].map((k) => this.bones.get(`cabo${c}${r}${k}`)!)
        this.chains.push({ bones, rest: bones.map((bone) => bone.quaternion.clone()), angle: new THREE.Vector2(), speed: new THREE.Vector2(), phase: c * 1.7 + r * 0.9 })
      }
    this.actions.get(this.idle)!.play()
    this.mixer.update(0)
    this.ready = true
  }

  paint(gold: string, cyan: string, finish: Settings['characterFinish']) {
    const look = FINISH[finish]
    this.materials.get('ouro')?.color.set(gold).multiplyScalar(0.72)
    const energy = this.materials.get('energia')
    energy?.emissive.set(cyan)
    energy?.color.set(cyan).multiplyScalar(0.25)
    this.materials.get('corpo')?.color.set(look.body)
    const body = this.materials.get('corpo')
    if (body) body.roughness = look.rough
    this.materials.get('metal')?.color.set(look.metal)
  }

  bone(name: string) {
    return this.bones.get(name)
  }

  position(name: string, out = new THREE.Vector3()) {
    return this.bones.get(name)?.getWorldPosition(out) ?? out
  }

  restHand(target: (() => THREE.Vector3) | null) {
    if (target) this.rest = { target, weight: this.rest?.weight ?? 0, active: true }
    else if (this.rest) this.rest.active = false
  }

  follow(active: boolean) {
    if (this.following === active) return
    this.following = active
    if (!this.gesture) this.fade(active ? 'acompanhar' : this.idle, 0.4)
  }

  private fade(name: string, duration: number) {
    const next = this.actions.get(name)
    if (!next) return
    for (const [key, action] of this.actions) if (key !== name && action.isRunning()) action.fadeOut(duration)
    next.reset().setEffectiveWeight(1).fadeIn(duration).play()
  }

  play(name: Gesture, target?: THREE.Vector3) {
    if (!this.ready || this.mode === 'parada') return
    this.stampTarget = name === 'registrar' ? (target ?? null) : null
    this.point = null
    if (target) {
      const local = this.root.worldToLocal(target.clone())
      this.gazeGoal = THREE.MathUtils.clamp(Math.atan2(local.x, Math.max(local.z, 0.5)) * 0.35, -0.55, 0.55)
      if (name === 'apontar') {
        const side: Side = local.x > 0.4 ? 'E' : 'D'
        this.point = { target: target.clone(), time: 0, side }
        if (side === 'E') {
          this.gesture = { name, time: 0, length: 1.5 }
          return
        }
      }
    }
    const action = this.actions.get(name)!
    this.gesture = { name, time: 0, length: action.getClip().duration }
    this.fade(name, 0.14)
  }

  get busy() {
    return this.gesture !== null
  }

  update(delta: number, intensity: number) {
    if (!this.ready) return
    const amount = this.mode === 'completa' ? intensity : this.mode === 'discreta' ? intensity * 0.45 : 0
    if (this.gesture) {
      this.gesture.time += delta
      if (this.gesture.time >= this.gesture.length - 0.12) {
        this.gesture = null
        this.gazeGoal = 0
        this.stampTarget = null
        this.fade(this.following ? 'acompanhar' : this.idle, 0.35)
      }
    } else if (amount > 0 && !this.following) {
      this.idleTimer += delta
      if (this.idleTimer > 13) {
        this.idleTimer = 0
        this.idle = this.idle === 'repousoA' ? 'repousoB' : 'repousoA'
        this.fade(this.idle, 1.1)
      }
    }
    this.mixer.update(this.gesture ? delta : delta * amount)
    this.gaze += (this.gazeGoal - this.gaze) * Math.min(1, delta * 7)
    this.turn('peito', this.gaze * 0.4)
    this.turn('cabeca', this.gaze * 0.7)
    this.root.updateMatrixWorld(true)
    this.arms(delta)
    this.cables(delta, amount)
  }

  private turn(name: string, angle: number) {
    const bone = this.bones.get(name)
    if (bone && Math.abs(angle) > 0.0005) bone.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(UP, angle))
  }

  private arms(delta: number) {
    if (this.rest) {
      const goal = this.rest.active && !(this.point?.side === 'E') ? 1 : 0
      this.rest.weight += (goal - this.rest.weight) * Math.min(1, delta * 6)
      if (this.rest.weight > 0.01) this.solve({ side: 'E', target: this.rest.target, weight: this.rest.weight, goal })
    }
    if (this.point) {
      this.point.time += delta
      const t = this.point.time
      const weight = THREE.MathUtils.smoothstep(t, 0.14, 0.42) * (1 - THREE.MathUtils.smoothstep(t, 1.0, 1.45))
      const shoulder = this.position(`braco${this.point.side}`)
      const target = shoulder.clone().add(this.point.target.clone().sub(shoulder).setLength(1.66))
      if (weight > 0.01) this.solve({ side: this.point.side, target: () => target, weight, goal: 1 })
      if (t > 1.5) this.point = null
    }
    if (this.stampTarget && this.gesture) {
      const t = this.gesture.time
      const weight = THREE.MathUtils.smoothstep(t, 0.3, 0.76) * (1 - THREE.MathUtils.smoothstep(t, 1.25, 1.8))
      if (weight > 0.01) this.solve({ side: 'D', target: () => this.stampTarget!, weight, goal: 1 })
    }
  }

  private solve(reach: Reach) {
    const [upper, lower, hand] = [`braco${reach.side}`, `antebraco${reach.side}`, `mao${reach.side}`].map((name) => this.bones.get(name)!)
    const a = upper.getWorldPosition(new THREE.Vector3())
    const b = lower.getWorldPosition(new THREE.Vector3())
    const c = hand.getWorldPosition(new THREE.Vector3())
    const target = c.clone().lerp(reach.target(), reach.weight)
    const [l1, l2] = [a.distanceTo(b), b.distanceTo(c)]
    const line = target.clone().sub(a)
    const distance = THREE.MathUtils.clamp(line.length(), Math.abs(l1 - l2) + 0.02, l1 + l2 - 0.015)
    line.normalize()
    const pole = new THREE.Vector3(reach.side === 'E' ? 0.75 : -0.75, -0.7, -0.6)
    pole.addScaledVector(line, -pole.dot(line)).normalize()
    const along = (l1 * l1 - l2 * l2 + distance * distance) / (2 * distance)
    const height = Math.sqrt(Math.max(0, l1 * l1 - along * along))
    const wanted = a.clone().addScaledVector(line, along).addScaledVector(pole, height)
    const elbow = b.clone().lerp(wanted, reach.weight).sub(a).setLength(l1).add(a)
    this.aim(upper, a, b, elbow)
    const end = hand.getWorldPosition(new THREE.Vector3())
    this.aim(lower, elbow, end, a.clone().addScaledVector(line, distance))
  }

  private aim(bone: THREE.Bone, origin: THREE.Vector3, from: THREE.Vector3, to: THREE.Vector3) {
    const swing = new THREE.Quaternion().setFromUnitVectors(from.clone().sub(origin).normalize(), to.clone().sub(origin).normalize())
    const world = bone.getWorldQuaternion(new THREE.Quaternion()).premultiply(swing)
    const parent = bone.parent!.getWorldQuaternion(new THREE.Quaternion()).invert()
    bone.quaternion.copy(parent.multiply(world))
    bone.updateMatrixWorld(true)
  }

  private cables(delta: number, amount: number) {
    const head = this.bones.get('cabeca')!.getWorldQuaternion(new THREE.Quaternion())
    const change = this.headRotation.clone().invert().multiply(head)
    this.headRotation.copy(head)
    const step = Math.min(delta, 0.05)
    if (step <= 0) return
    const scale = Math.sign(change.w) * 2 / Math.max(delta, 0.008)
    const force = new THREE.Vector2(THREE.MathUtils.clamp(change.x * scale, -3, 3), THREE.MathUtils.clamp(change.y * scale, -3, 3))
    const time = this.mixer.time
    for (const chain of this.chains) {
      chain.speed.x += (-chain.angle.x * 70 - chain.speed.x * 7 - force.x * 9) * step
      chain.speed.y += (-chain.angle.y * 70 - chain.speed.y * 7 - force.y * 9) * step
      chain.angle.addScaledVector(chain.speed, step)
      chain.angle.clampLength(0, 0.4)
      const sway = Math.sin(time * 1.1 + chain.phase) * 0.018 * amount
      chain.bones.forEach((bone, k) => {
        const lag = 0.6 + k * 0.5
        const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(chain.angle.x * lag + sway * (k + 1), chain.angle.y * lag + sway * 0.7, 0))
        bone.quaternion.copy(chain.rest[k]).premultiply(turn)
      })
    }
  }
}

const UP = new THREE.Vector3(0, 1, 0)
