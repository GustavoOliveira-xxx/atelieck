import * as THREE from 'three'
import type { GraphEdge, GraphNode, Project, Settings } from '../../shared/types'
import { CENTER, DOCK, Instrument, type Target } from './instrumento'
import { MapField } from './mapa'
import { createEnvironment, createMaterials, glowTexture, PALETTES } from './materiais'
import { Character, type Gesture } from './personagem'

export interface Destination {
  to: string
  id?: string
}

export interface Free {
  x: number
  y: number
  w: number
  h: number
}

interface View {
  target: THREE.Vector3
  direction: THREE.Vector3
  span: number
  wide: number
  reading?: boolean
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
const FOV = 34

export interface SceneEvents {
  navigate: (target: Target) => void
  hover: (label: string | null, x: number, y: number) => void
  labels: (items: { id: string; x: number; y: number }[]) => void
  node: (id: string) => void
}

export class Scene {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 140)
  private materials = createMaterials()
  private instrument: Instrument
  private character = new Character()
  private map: MapField
  private clock = new THREE.Clock()
  private key = new THREE.DirectionalLight(0xffe2b0, 2.4)
  private rim = new THREE.DirectionalLight(0x8fdcff, 1.8)
  private spark: THREE.Points
  private sparkState = { time: 9, velocity: new Float32Array(48 * 3) }
  private pulse: THREE.Sprite
  private pulseState: { path: THREE.CatmullRomCurve3; time: number; length: number } | null = null
  private place: Destination = { to: 'painel' }
  private free: Free = { x: 0, y: 0, w: 1, h: 1 }
  private from = { position: v(5, 6, 20), target: v(0, 4, 0), offset: new THREE.Vector2() }
  private now = { position: v(5, 6, 20), target: v(0, 4, 0), offset: new THREE.Vector2() }
  private travel = 1
  private travelTime = 0.45
  private selected: string | null = null
  private plateOpen = 0
  private highlighted: string | null = null
  private lensGoal = 1.1
  private wheelGoal = 0
  private wheel = 0
  private bladeOut = 0
  private pan = new THREE.Vector2()
  private zoom = 1
  private reduced = false
  private intensity = 1
  private effects: Settings['effects'] = 'moderados'
  private quality: Settings['quality'] = 'auto'
  private showCharacter = true
  private ratio = 1
  private slow = 0
  private visible = true
  private frame = 0
  private last = 0
  private tick = 0
  private cost = 0
  private drawn = false
  private dirty = true
  private exposure = 1
  private pointer = new THREE.Vector2()
  private hovered: THREE.Object3D | null = null
  private drag: { x: number; y: number; moved: boolean } | null = null
  private raycaster = new THREE.Raycaster()
  private background: THREE.Texture | null = null
  private cleanup: (() => void)[] = []
  fps = 0

  constructor(
    private canvas: HTMLCanvasElement,
    private events: SceneEvents
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'default' })
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.scene.environment = createEnvironment(this.renderer)
    this.scene.environmentIntensity = 0.85
    this.instrument = new Instrument(this.materials, () => (this.dirty = true))
    this.scene.add(this.instrument.root, this.character.root)
    this.map = new MapField(this.materials)
    this.instrument.table.add(this.map.root)
    this.key.position.set(6, 13, 11)
    this.key.castShadow = true
    this.key.shadow.mapSize.set(1024, 1024)
    Object.assign(this.key.shadow.camera, { left: -9, right: 9, top: 10, bottom: -6, near: 2, far: 40 })
    this.key.shadow.bias = -0.0008
    this.key.shadow.normalBias = 0.03
    this.rim.position.set(-8, 9, -9)
    this.scene.add(this.key, this.rim)
    this.backdrop()

    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(48 * 3), 3))
    const glow = glowTexture()
    this.spark = new THREE.Points(geometry, new THREE.PointsMaterial({ map: glow, color: 0x2fd0f5, size: 0.16, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }))
    this.spark.frustumCulled = false
    this.spark.visible = false
    this.pulse = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffcf6b, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }))
    this.pulse.scale.setScalar(0.9)
    this.pulse.visible = false
    this.scene.add(this.spark, this.pulse)

    const listen = <K extends keyof HTMLElementEventMap>(name: K, fn: (event: HTMLElementEventMap[K]) => void) => {
      canvas.addEventListener(name, fn, { passive: true })
      this.cleanup.push(() => canvas.removeEventListener(name, fn))
    }
    listen('pointermove', (event) => this.move(event))
    listen('pointerdown', (event) => {
      this.drag = { x: event.clientX, y: event.clientY, moved: false }
      canvas.setPointerCapture(event.pointerId)
      const plaque = this.pick()
      if (plaque) this.pressed(plaque)
    })
    listen('pointerup', () => {
      if (this.drag && !this.drag.moved) this.click()
      this.drag = null
    })
    listen('pointerleave', () => this.hover(null))
    listen('wheel', (event) => {
      if (this.place.to !== 'mapa') return
      this.zoom = THREE.MathUtils.clamp(this.zoom * Math.exp(event.deltaY * 0.001), 0.35, 1.5)
      this.snapView()
    })
    const observer = new ResizeObserver(() => this.resize())
    observer.observe(canvas.parentElement!)
    this.cleanup.push(() => observer.disconnect())
    this.resize()
    this.travel = 1
    this.snapView()
    this.loop = this.loop.bind(this)
    this.frame = requestAnimationFrame(this.loop)
  }

  async load() {
    await this.character.load('/modelos/warlocks.glb')
    const hand = this.character.bone('maoD')
    if (hand) {
      this.instrument.stylus.position.set(-0.1, -0.35, 0.12)
      this.instrument.stylus.rotation.set(1.9, 0, 0.3)
      hand.add(this.instrument.stylus)
    }
    this.applySettings(this.settings)
    this.arrive()
    this.dirty = true
  }

  private backdrop() {
    const group = new THREE.Group()
    const { metal, gold, energy } = this.materials
    for (const [radius, z, tilt] of [[15, -14, 0.1], [22, -24, -0.22], [31, -34, 0.3]] as const) {
      const arc = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.12, 6, 160, Math.PI * 1.6), metal)
      arc.position.set(0, 5, z)
      arc.rotation.set(tilt, tilt * 1.4, radius)
      const thin = new THREE.Mesh(new THREE.TorusGeometry(radius + 0.7, 0.035, 5, 160, Math.PI * 1.3), gold)
      thin.position.copy(arc.position)
      thin.rotation.copy(arc.rotation)
      group.add(arc, thin)
    }
    const count = 26
    const segment = new THREE.CylinderGeometry(0.13, 0.15, 0.92, 8)
    const parts = new THREE.InstancedMesh(segment, metal, count * 7)
    const bright = new THREE.InstancedMesh(segment, gold, count * 3)
    const tips = new THREE.InstancedMesh(segment, energy, count)
    const [matrix, up, scale] = [new THREE.Matrix4(), v(0, 1, 0), v(1, 1, 1)]
    let [a, b] = [0, 0]
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2
      const start = v(Math.cos(angle) * 11.5, 4.6 + Math.sin(angle) * 10.5, -9 - (i % 3) * 2)
      const direction = v(Math.cos(angle), Math.sin(angle), -0.25).normalize()
      for (let k = 0; k < 11; k++) {
        direction.applyAxisAngle(v(0, 0, 1), (i % 2 ? 0.07 : -0.07)).normalize()
        const quaternion = new THREE.Quaternion().setFromUnitVectors(up, direction)
        matrix.compose(start, quaternion, scale)
        if (k === 10) tips.setMatrixAt(i, matrix)
        else if (k % 4 === 2) bright.setMatrixAt(b++, matrix)
        else parts.setMatrixAt(a++, matrix)
        start.addScaledVector(direction, 1)
      }
    }
    parts.count = a
    bright.count = b
    group.add(parts, bright, tips)
    this.scene.add(group)
  }

  private settings!: Settings

  applySettings(settings: Settings, reduced = this.reduced) {
    this.settings = settings
    this.reduced = reduced
    this.intensity = reduced ? 0 : settings.motionIntensity
    this.effects = settings.effects
    this.quality = settings.quality
    this.showCharacter = settings.characterVisible
    this.character.root.visible = settings.characterVisible
    this.character.mode = reduced ? 'parada' : settings.characterMotion
    this.materials.gold.color.set(settings.gold).multiplyScalar(0.78)
    this.materials.energy.emissive.set(settings.cyan)
    this.materials.energy.color.set(settings.cyan).multiplyScalar(0.2)
    this.materials.energy.emissiveIntensity = settings.effects === 'altos' ? 1.8 : settings.effects === 'moderados' ? 1.2 : 0.8
    for (const plaque of this.instrument.plaques.values()) plaque.rimMaterial.color.copy(this.materials.gold.color)
    ;(this.spark.material as THREE.PointsMaterial).color.set(settings.cyan)
    this.pulse.material.color.set(settings.gold)
    const palette = PALETTES[settings.background]
    this.scene.fog = new THREE.Fog(palette.deep, 26, 62)
    this.key.color.set(palette.key)
    this.key.castShadow = !['baixa', 'fixa'].includes(settings.quality) && settings.effects !== 'minimos'
    if (settings.backgroundImage) {
      new THREE.TextureLoader().load(`/_anexo/${settings.backgroundImage}`, (texture) => {
        texture.colorSpace = THREE.SRGBColorSpace
        this.background?.dispose()
        this.background = texture
        this.scene.background = texture
        this.scene.backgroundIntensity = 0.35
        this.cover()
        this.dirty = true
      })
    } else {
      this.background?.dispose()
      const canvas = document.createElement('canvas')
      canvas.width = 16
      canvas.height = 256
      const g = canvas.getContext('2d')!
      const gradient = g.createLinearGradient(0, 0, 0, 256)
      const css = (color: number) => `#${color.toString(16).padStart(6, '0')}`
      gradient.addColorStop(0, css(palette.deep))
      gradient.addColorStop(0.55, css(palette.haze))
      gradient.addColorStop(1, css(palette.deep))
      g.fillStyle = gradient
      g.fillRect(0, 0, 16, 256)
      this.background = new THREE.CanvasTexture(canvas)
      this.background.colorSpace = THREE.SRGBColorSpace
      this.scene.background = this.background
      this.scene.backgroundIntensity = 1
    }
    this.character.paint(settings.gold, settings.cyan, settings.characterFinish)
    this.ratio = { auto: Math.min(devicePixelRatio, 1.25), alta: Math.min(devicePixelRatio, 2), media: 1, baixa: 0.65, fixa: 1 }[settings.quality]
    this.resize()
    this.dirty = true
  }

  private cover() {
    if (!this.background?.image || !this.settings.backgroundImage) return
    const image = this.background.image as HTMLImageElement
    const scale = this.camera.aspect / (image.width / image.height)
    this.background.repeat.set(Math.min(1, scale), Math.min(1, 1 / scale))
    this.background.offset.set((1 - this.background.repeat.x) / 2, (1 - this.background.repeat.y) / 2)
  }

  setProjects(projects: Project[]) {
    this.instrument.setProjects(projects)
    for (const plaque of this.instrument.plaques.values()) plaque.rimMaterial.color.copy(this.materials.gold.color)
    this.align()
    this.dirty = true
  }

  setStages(count: number) {
    this.instrument.setStages(count)
    this.dirty = true
  }

  setGraph(nodes: GraphNode[], edges: GraphEdge[]) {
    this.map.set(nodes, edges)
    this.dirty = true
  }

  selectNode(id: string | null) {
    this.map.select(id)
    this.dirty = true
  }

  setFree(free: Free) {
    const same = (Object.keys(free) as (keyof Free)[]).every((key) => Math.abs(free[key] - this.free[key]) < 0.004)
    if (same) return
    this.free = free
    if (this.travel < 1) return
    this.depart()
  }

  go(place: Destination) {
    if (place.to === this.place.to && place.id === this.place.id) return
    const before = this.place
    this.place = place
    if (place.to !== before.to) {
      this.pan.set(0, 0)
      this.zoom = 1
    }
    this.depart()
    this.arrive()
    if (!this.reduced && this.showCharacter && this.visible) {
      const look = this.view().target
      if (!['painel', 'ajustes'].includes(place.to)) this.character.play('apontar', look)
      this.sendPulse(CENTER.clone().add(v(0, 0, 0.6)), look)
    }
  }

  private arrive() {
    const { to, id } = this.place
    this.selected = ['projeto', 'dia'].includes(to) ? (id ?? null) : null
    this.plateOpen = to === 'projeto' ? 1 : to === 'dia' ? 0.55 : 0
    this.instrument.stylus.visible = to === 'notas' || to === 'nota'
    this.character.follow(to === 'dia' && !this.reduced)
    const grip = v(1.62, 3.5, 0.62)
    this.character.restHand(['painel', 'projetos', 'projeto', 'dia'].includes(to) ? () => grip : null)
    if (to === 'nota' && id) {
      let turn = 0
      for (const char of id) turn = (turn * 31 + char.charCodeAt(0)) % 34
      this.wheelGoal = Math.round(this.wheel / (Math.PI * 2)) * Math.PI * 2 + (turn / 34) * Math.PI * 2
    }
    this.align()
  }

  private align() {
    const plaque = this.selected ? this.instrument.plaques.get(this.selected) : null
    if (!plaque) return
    const wanted = Math.PI * 0.94 - plaque.angle
    const turn = Math.PI * 2
    this.ringGoal = wanted + Math.round((this.instrument.ringAngle - wanted) / turn) * turn
  }

  private ringGoal = 0

  closePlate(id: string) {
    if (this.selected === id) this.plateOpen = 0
    this.dirty = true
  }

  openPlate(id: string) {
    if (this.selected === id) this.plateOpen = this.place.to === 'dia' ? 0.55 : 1
  }

  highlight(id: string | null) {
    this.highlighted = id
    this.dirty = true
  }

  gesture(name: Gesture) {
    if (this.reduced) return
    if (name === 'registrar') this.character.play(name, DOCK.clone().add(v(0.05, 0.35, 0.2)))
    else if (name === 'sugerir') this.character.play(name, this.highlighted && this.instrument.plaques.get(this.highlighted) ? this.instrument.plaques.get(this.highlighted)!.group.position : undefined)
    else this.character.play(name)
  }

  completeTask() {
    const { rails, cars } = this.instrument
    const car = cars[cars.length - 1]
    this.gesture('concluir')
    const end = rails.localToWorld(v(1.8, 0.1, car.position.z))
    window.setTimeout(() => {
      this.sendPulse(this.character.position('maoD'), end)
      this.burst(this.character.position('maoD'))
      window.setTimeout(() => this.burst(end), this.reduced ? 0 : 420)
    }, this.reduced ? 0 : 620)
  }

  moveCar(index: number, total: number) {
    const car = this.instrument.cars[Math.min(index, this.instrument.cars.length - 1)]
    if (!car) return
    car.userData.goal = -1.8 + ((index + 1) / Math.max(1, total)) * 3.6
    car.position.x = this.reduced ? car.userData.goal : -1.8
    this.dirty = true
  }

  searched(count: number, text: string) {
    let seed = 0
    for (const char of text) seed = (seed * 31 + char.codePointAt(0)!) % 97
    this.lensGoal = 0.85 + (seed / 97) * 0.5 + Math.min(count, 60) / 200
    this.dirty = true
  }

  private burst(at: THREE.Vector3) {
    if (this.reduced || this.effects === 'minimos') return
    const position = this.spark.geometry.getAttribute('position') as THREE.BufferAttribute
    for (let i = 0; i < position.count; i++) {
      position.setXYZ(i, at.x, at.y, at.z)
      const direction = v(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).normalize().multiplyScalar(0.8 + Math.random() * 1.8)
      direction.toArray(this.sparkState.velocity, i * 3)
    }
    position.needsUpdate = true
    this.spark.geometry.setDrawRange(0, this.effects === 'altos' ? 48 : 26)
    this.sparkState.time = 0
    this.spark.visible = true
  }

  private sendPulse(from: THREE.Vector3, to: THREE.Vector3) {
    if (this.reduced || this.effects === 'minimos') return
    const middle = from.clone().lerp(to, 0.5).add(v(0, 0.8, 0.8))
    this.pulseState = { path: new THREE.CatmullRomCurve3([from, middle, to]), time: 0, length: 0.42 }
  }

  private view(): View {
    const { to } = this.place
    const dock = { target: v(-0.85, 4.65, 0.5), direction: v(0.06, 0.05, 1), span: 4.7, wide: 4.4, reading: true }
    if (to === 'projetos') return { target: v(0, 4.4, -2.6), direction: v(-0.08, 0.06, 1), span: 17.4, wide: 17 }
    if (to === 'projeto' || to === 'dia') return dock
    if (to === 'notas' || to === 'nota') return { target: v(-7.2, 2.5, 3), direction: v(0.62, 0.3, 0.9), span: 5.6, wide: 4.6, reading: true }
    if (to === 'tarefas') return { target: v(7.2, 1.25, 2.7), direction: v(-0.42, 0.62, 0.9), span: 4.2, wide: 5.6, reading: true }
    if (to === 'busca') {
      const angle = this.lensGoal
      return { target: v(CENTER.x + Math.cos(1.1) * 5.7, CENTER.y + Math.sin(angle > 0 ? 1.1 : angle) * 5.7, CENTER.z + 0.8), direction: v(0.14, -0.04, 1), span: 6.4, wide: 6, reading: true }
    }
    if (to === 'mapa') return { target: v(this.pan.x, 0.4, -17 + this.pan.y), direction: v(0, 1, 0.62), span: 15.5 * this.zoom, wide: 16.5 * this.zoom }
    if (to === 'navegador') return { target: v(4.6, 7.4, 0.6), direction: v(-0.28, 0.06, 1), span: 2.9, wide: 4, reading: true }
    if (to === 'ajustes') return { target: v(0.1, 4.95, 0), direction: v(0.2, 0.02, 1), span: 4.6, wide: 3.6 }
    return { target: v(0, 4.35, -1.6), direction: v(0.34, 0.13, 1), span: 16.6, wide: 16 }
  }

  private pose() {
    const view = this.view()
    const { free } = this
    const tan = Math.tan((FOV * Math.PI) / 360)
    const distance = Math.max(view.span / Math.max(free.h, 0.2), view.wide / Math.max(free.w, 0.16) / this.camera.aspect) / (2 * tan)
    return {
      position: view.target.clone().addScaledVector(view.direction.clone().normalize(), distance), target: view.target,
      offset: new THREE.Vector2(free.x + free.w / 2 - 0.5, free.y + free.h / 2 - 0.5)
    }
  }

  private depart() {
    this.from = { position: this.now.position.clone(), target: this.now.target.clone(), offset: this.now.offset.clone() }
    this.travel = 0
    const distance = this.from.position.distanceTo(this.pose().position)
    this.travelTime = this.reduced || !this.visible ? 0 : THREE.MathUtils.clamp(0.3 + distance / 90, 0.3, 0.55)
    if (this.travelTime === 0) this.snapView()
    this.dirty = true
  }

  private snapView() {
    this.travel = 1
    this.now = this.pose()
    this.camera.position.copy(this.now.position)
    this.dirty = true
  }

  private resize() {
    const parent = this.canvas.parentElement!
    const [w, h] = [Math.max(1, parent.clientWidth), Math.max(1, parent.clientHeight)]
    this.renderer.setPixelRatio(this.ratio)
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.cover()
    if (this.travel >= 1) this.snapView()
    this.dirty = true
  }

  setVisible(visible: boolean) {
    if (this.visible === visible) return
    this.visible = visible
    cancelAnimationFrame(this.frame)
    if (visible) {
      this.clock.getDelta()
      this.dirty = true
      this.frame = requestAnimationFrame(this.loop)
    }
  }

  private move(event: PointerEvent) {
    const box = this.canvas.getBoundingClientRect()
    this.pointer.set(((event.clientX - box.left) / box.width) * 2 - 1, -((event.clientY - box.top) / box.height) * 2 + 1)
    if (this.drag) {
      const [dx, dy] = [event.clientX - this.drag.x, event.clientY - this.drag.y]
      if (Math.hypot(dx, dy) > 4) this.drag.moved = true
      if (this.drag.moved && this.place.to === 'mapa') {
        const unit = (15.5 * this.zoom) / this.free.h / box.height
        this.pan.x = THREE.MathUtils.clamp(this.pan.x - dx * unit, -9, 9)
        this.pan.y = THREE.MathUtils.clamp(this.pan.y - dy * unit * 1.15, -9, 9)
        this.drag.x = event.clientX
        this.drag.y = event.clientY
        this.snapView()
      }
      if (this.drag.moved && ['painel', 'projetos'].includes(this.place.to)) {
        this.ringGoal -= dx * 0.004
        this.drag.x = event.clientX
        this.drag.y = event.clientY
        this.dirty = true
      }
      return
    }
    this.hover(this.pick(), event.clientX, event.clientY)
  }

  private pick() {
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const objects = this.place.to === 'mapa' ? this.map.heads.children : [...this.instrument.targets, ...[...this.instrument.plaques.values()].map((plaque) => plaque.group)]
    let node: THREE.Object3D | null = this.raycaster.intersectObjects(objects, true)[0]?.object ?? null
    while (node && !node.userData.target && !node.userData.node) node = node.parent
    return node
  }

  private hover(object: THREE.Object3D | null, x = 0, y = 0) {
    const label = object?.userData.node ? (this.map.points.get(object.userData.node)?.node.title ?? null) : ((object?.userData.target as Target | undefined)?.label ?? null)
    this.canvas.style.cursor = object ? 'pointer' : this.place.to === 'mapa' ? 'grab' : ''
    if (object !== this.hovered) {
      this.hovered = object
      this.dirty = true
    }
    this.events.hover(label, x, y)
  }

  private pressed(object: THREE.Object3D) {
    for (const plaque of this.instrument.plaques.values()) if (plaque.group === object) plaque.press = 1
    this.dirty = true
  }

  private click() {
    const object = this.pick()
    if (!object) return
    if (object.userData.node) this.events.node(object.userData.node)
    else this.events.navigate(object.userData.target)
  }

  private loop(time: number) {
    if (!this.visible) return
    this.frame = requestAnimationFrame(this.loop)
    const still = this.intensity === 0 || this.quality === 'fixa'
    const moving = this.travel < 1 || this.character.busy || !!this.pulseState || this.spark.visible || this.settling
    const reading = this.view().reading
    if (this.drawn) this.cost += (Math.min(time - this.tick, 1000) - this.cost) * 0.3
    this.drawn = false
    this.tick = time
    const rest = this.cost > 60 ? this.cost * 6 : 0
    const wait = moving || this.dirty ? 0 : still ? Infinity : Math.max(rest, reading ? 1000 / 20 : 1000 / 30)
    if (time - this.last < wait - 2) return
    this.drawn = true
    const elapsed = time - this.last
    this.last = time
    this.dirty = false
    this.update(Math.min(this.clock.getDelta(), 0.1), still)
    this.renderer.render(this.scene, this.camera)
    if (moving && elapsed < 1000) {
      this.fps = this.fps ? this.fps * 0.92 + (1000 / elapsed) * 0.08 : 1000 / elapsed
      if (this.quality === 'auto') this.adapt(elapsed)
    }
  }

  private adapt(elapsed: number) {
    this.slow = THREE.MathUtils.clamp(this.slow + (elapsed > 30 ? 1 : -0.5), 0, 40)
    if (this.slow < 40) return
    this.slow = 0
    if (this.key.castShadow) this.key.castShadow = false
    else if (this.ratio > 0.6) {
      this.ratio = Math.max(0.6, this.ratio * 0.8)
      this.renderer.setPixelRatio(this.ratio)
      this.resize()
    }
  }

  private settling = false

  private update(delta: number, still: boolean) {
    const { instrument } = this
    const instant = this.reduced || this.quality === 'fixa'
    const ease = instant ? 1 : 1 - Math.exp(-delta * 8)
    const time = this.clock.elapsedTime
    if (this.travel < 1) {
      this.travel = this.travelTime ? Math.min(1, this.travel + delta / this.travelTime) : 1
      const t = this.travel
      const s = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
      const goal = this.pose()
      this.now.position.lerpVectors(this.from.position, goal.position, s)
      this.now.target.lerpVectors(this.from.target, goal.target, s)
      this.now.offset.lerpVectors(this.from.offset, goal.offset, s)
    }
    const breathing = still || this.view().reading || this.place.to === 'mapa' ? 0 : this.intensity
    this.camera.position.copy(this.now.position)
    this.camera.position.x += Math.sin(time * 0.23) * 0.16 * breathing
    this.camera.position.y += Math.sin(time * 0.31) * 0.1 * breathing
    this.camera.up.set(0, 1, 0)
    this.camera.lookAt(this.now.target)
    const parent = this.canvas.parentElement!
    const [w, h] = [parent.clientWidth, parent.clientHeight]
    this.camera.setViewOffset(w, h, -this.now.offset.x * w, -this.now.offset.y * h, w, h)

    const ring = this.ringGoal - instrument.ringAngle
    instrument.ringAngle += ring * ease
    instrument.outer.rotation.z = instrument.ringAngle
    const lens = this.lensGoal - instrument.lensAngle
    instrument.lensAngle += lens * ease * 0.7
    const flow = time * this.intensity
    if (!still) {
      instrument.middle.rotation.z = -flow * 0.02
      instrument.arm.rotation.z = 0.72 + Math.sin(flow * 0.12) * 0.16
      instrument.gyro.forEach((group, i) => (group.rotation.z = flow * [0.05, -0.07, 0.06][i]))
    }
    const angle = instrument.lensAngle
    instrument.lens.position.set(CENTER.x + Math.cos(angle) * 5.7, CENTER.y + Math.sin(angle) * 5.7, CENTER.z + 0.75)
    instrument.lens.rotation.z = angle - Math.PI / 2

    const wheel = this.wheelGoal - this.wheel
    this.wheel += wheel * ease
    instrument.drumWheel.rotation.x = this.wheel
    const out = ['nota', 'notas'].includes(this.place.to) ? (this.place.to === 'nota' ? 1 : 0.45) : 0.2
    const blade = out - this.bladeOut
    this.bladeOut += blade * ease
    instrument.blade.position.set(0, 1.1 + this.bladeOut * 0.62, 0.25 + this.bladeOut * 0.85)
    instrument.blade.rotation.x = -0.12 - this.bladeOut * 0.1

    let cars = 0
    for (const car of instrument.cars) {
      const gap = car.userData.goal - car.position.x
      cars = Math.max(cars, Math.abs(gap))
      car.position.x += gap * ease * 0.8
    }
    const open = this.place.to === 'navegador' ? 1 : 0
    let shutter = 0
    for (const mesh of instrument.shutters) {
      const side = mesh.userData.side as string
      const [x, y, z] = { e: [-0.74 - open * 0.72, 0, 0.1], d: [0.74 + open * 0.72, 0, 0.1], c: [0, 0.46 + open * 0.44, 0.05], b: [0, -0.46 - open * 0.44, 0.05] }[side]!
      shutter = Math.max(shutter, mesh.position.distanceTo(v(x, y, z)))
      mesh.position.lerp(v(x, y, z), ease)
    }
    let plates = 0
    for (const [id, plaque] of instrument.plaques) {
      const wanted = id === this.selected ? this.plateOpen : 0
      plates = Math.max(plates, Math.abs(wanted - plaque.open), id === this.selected ? 1 - plaque.dock : plaque.dock)
      plaque.open += (wanted - plaque.open) * ease * (plaque.dock > 0.5 || wanted === 0 ? 1 : 0.1)
      if (Math.abs(wanted - plaque.open) < 0.002) plaque.open = wanted
      const bright = this.hovered === plaque.group || this.highlighted === id
      plaque.rimMaterial.emissive.set(bright ? this.settings.cyan : 0x000000)
      plaque.rimMaterial.emissiveIntensity = bright ? 0.9 : 0
    }
    instrument.place(delta, this.selected, instant)
    this.settling = !instant && [ring, wheel, blade, shutter, plates, lens, cars].some((gap) => Math.abs(gap) > 0.01)

    for (const object of instrument.targets) {
      const wanted = this.hovered === object ? 1.045 : 1
      object.scale.setScalar(THREE.MathUtils.lerp(object.scale.x, wanted, instant ? 1 : 0.35))
    }
    if (this.showCharacter) this.character.update(delta, this.intensity)

    const dim = this.view().reading ? (this.place.to === 'navegador' ? 0.55 : 0.82) : 1.12
    this.exposure += (dim - this.exposure) * ease
    this.renderer.toneMappingExposure = this.exposure
    this.particles(delta)

    if (this.place.to === 'mapa') {
      const items: { id: string; x: number; y: number }[] = []
      this.camera.updateMatrixWorld()
      const point = new THREE.Vector3()
      for (const id of this.map.points.keys()) {
        this.map.top(id, point)?.project(this.camera)
        items.push({ id, x: ((point.x + 1) / 2) * w, y: ((1 - point.y) / 2) * h })
      }
      this.events.labels(items)
    }
  }

  private particles(delta: number) {
    if (this.spark.visible) {
      this.sparkState.time += delta
      const position = this.spark.geometry.getAttribute('position') as THREE.BufferAttribute
      const { velocity } = this.sparkState
      for (let i = 0; i < position.count; i++) {
        velocity[i * 3 + 1] -= 3.2 * delta
        position.setXYZ(i, position.getX(i) + velocity[i * 3] * delta, position.getY(i) + velocity[i * 3 + 1] * delta, position.getZ(i) + velocity[i * 3 + 2] * delta)
      }
      position.needsUpdate = true
      ;(this.spark.material as THREE.PointsMaterial).opacity = Math.max(0, 1 - this.sparkState.time / 0.7)
      if (this.sparkState.time > 0.7) this.spark.visible = false
    }
    if (this.pulseState) {
      this.pulseState.time += delta
      const t = this.pulseState.time / this.pulseState.length
      this.pulse.visible = t < 1
      if (t < 1) this.pulse.position.copy(this.pulseState.path.getPoint(t))
      else this.pulseState = null
    }
  }

  inspect() {
    return {
      place: this.place, travelling: this.travel < 1, settling: this.settling, ringError: Math.abs(this.ringGoal - this.instrument.ringAngle), dock: this.selected ? (this.instrument.plaques.get(this.selected)?.dock ?? null) : null,
      target: this.now.target.toArray(), goal: this.pose().target.toArray(), position: this.now.position.toArray(), wanted: this.pose().position.toArray(), rendering: this.visible, fps: Math.round(this.fps),
      calls: this.renderer.info.render.calls, triangles: this.renderer.info.render.triangles, ratio: this.ratio, frames: this.renderer.info.render.frame
    }
  }

  dispose() {
    cancelAnimationFrame(this.frame)
    this.visible = false
    this.cleanup.forEach((fn) => fn())
    this.renderer.dispose()
  }
}
