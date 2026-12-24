import * as THREE from 'three'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { createCharacter } from './warlocks'

const { group, clips, triangles, bones } = createCharacter()

async function base64(data: ArrayBuffer) {
  let out = ''
  const bytes = new Uint8Array(data)
  for (let i = 0; i < bytes.length; i += 32768) out += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return btoa(out)
}

async function run() {
  const data = (await new GLTFExporter().parseAsync(group, { binary: true, animations: clips, onlyVisible: false })) as ArrayBuffer
  const model = await new GLTFLoader().parseAsync(data.slice(0), '')
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.1
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x6f6f6f)
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.03).texture
  scene.environmentIntensity = 0.75
  const key = new THREE.DirectionalLight(0xfff1dc, 2.2)
  key.position.set(3, 8, 6)
  const rim = new THREE.DirectionalLight(0xbfe9ff, 1.6)
  rim.position.set(-5, 6, -6)
  scene.add(key, rim, model.scene)
  const mixer = new THREE.AnimationMixer(model.scene)
  const shot = (width: number, height: number, from: [number, number, number], target: [number, number, number], span: number) => {
    renderer.setSize(width, height, false)
    const ratio = width / height
    const camera = new THREE.OrthographicCamera((-span * ratio) / 2, (span * ratio) / 2, span / 2, -span / 2, 0.1, 60)
    camera.position.set(...from)
    camera.lookAt(...target)
    renderer.render(scene, camera)
    return renderer.domElement.toDataURL('image/png').split(',')[1]
  }
  const images: Record<string, string> = {
    frente: shot(640, 1000, [0, 3.6, 20], [0, 3.6, 0], 7.6),
    lado: shot(640, 1000, [-20, 3.6, 0], [0, 3.6, 0], 7.6),
    costas: shot(640, 1000, [0, 3.6, -20], [0, 3.6, 0], 7.6),
    rosto: shot(900, 900, [0, 5.9, 20], [0, 5.9, 0], 2.6)
  }
  const moments: [string, number][] = [['repousoA', 1.5], ['repousoB', 2.6], ['apontar', 0.6], ['concluir', 0.5], ['sugerir', 1.1], ['registrar', 0.9]]
  for (const [name, time] of moments) {
    mixer.stopAllAction()
    mixer.clipAction(model.animations.find((clip) => clip.name === name)!).play()
    mixer.setTime(time)
    images[`clipe-${name}`] = shot(500, 720, [-5, 4.4, 20], [0, 3.6, 0], 7.6)
  }
  return { glb: await base64(data), images, info: { triangles, bones, clips: clips.map((clip) => clip.name) } }
}

;(window as any).run = run
