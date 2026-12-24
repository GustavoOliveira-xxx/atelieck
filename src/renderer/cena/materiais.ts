import * as THREE from 'three'
import type { Settings } from '../../shared/types'

export const PALETTES: Record<Settings['background'], { deep: number; haze: number; key: number }> = {
  grafite: { deep: 0x080a0d, haze: 0x141a20, key: 0xffe2b0 },
  abismo: { deep: 0x040b14, haze: 0x0b2234, key: 0xd8ecff },
  forja: { deep: 0x100806, haze: 0x2c170d, key: 0xffc88a },
  ametista: { deep: 0x0b0713, haze: 0x211432, key: 0xf0d8ff }
}

function scaleTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 2048
  canvas.height = 128
  const g = canvas.getContext('2d')!
  g.fillStyle = '#1a1d21'
  g.fillRect(0, 0, 2048, 128)
  g.fillStyle = '#c4902c'
  for (let i = 0; i < 180; i++) {
    const long = i % 10 === 0
    const mid = i % 5 === 0
    g.fillRect((i / 180) * 2048, 128 - (long ? 76 : mid ? 52 : 32), long ? 4 : 2.4, long ? 76 : mid ? 52 : 32)
  }
  g.fillRect(0, 118, 2048, 4)
  g.fillRect(0, 10, 2048, 3)
  g.font = '600 30px "Chakra Petch", sans-serif'
  g.textAlign = 'center'
  for (let i = 0; i < 18; i++) g.fillText(String(i * 20), (i / 18) * 2048 + 26, 46)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.anisotropy = 4
  return texture
}

export function createMaterials() {
  return {
    metal: new THREE.MeshStandardMaterial({ color: 0x23272c, metalness: 0.85, roughness: 0.42 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x111317, metalness: 0.7, roughness: 0.6 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xc98f22, metalness: 1, roughness: 0.33 }),
    engraved: new THREE.MeshStandardMaterial({ map: scaleTexture(), metalness: 0.85, roughness: 0.45 }),
    energy: new THREE.MeshStandardMaterial({ color: 0x06384a, emissive: 0x2fd0f5, emissiveIntensity: 1.2, roughness: 0.4 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x8fdcf2, metalness: 0.1, roughness: 0.04, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }),
    plate: new THREE.MeshStandardMaterial({ color: 0x20262d, metalness: 0.3, roughness: 0.58 }),
    paper: new THREE.MeshStandardMaterial({ color: 0x343b43, metalness: 0.45, roughness: 0.5 })
  }
}

export type Materials = ReturnType<typeof createMaterials>

export function createEnvironment(renderer: THREE.WebGLRenderer) {
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x0a0c0f)
  const box = (color: number, power: number, size: [number, number], position: [number, number, number]) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(...size), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }))
    mesh.position.set(...position)
    mesh.lookAt(0, 0, 0)
    scene.add(mesh)
  }
  box(0xfff0d8, 9, [7, 3], [2, 8, 5])
  box(0xffd9a0, 5, [2, 9], [-9, 2, 4])
  box(0x9fe6ff, 5, [2, 9], [9, 1, -3])
  box(0xffffff, 3, [9, 1.4], [0, 1, 10])
  box(0x35434f, 2, [16, 16], [0, -9, 0])
  const generator = new THREE.PMREMGenerator(renderer)
  const target = generator.fromScene(scene, 0.02)
  generator.dispose()
  return target.texture
}

export function glowTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const g = canvas.getContext('2d')!
  const gradient = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  gradient.addColorStop(0, 'rgba(255,255,255,1)')
  gradient.addColorStop(0.25, 'rgba(255,255,255,.55)')
  gradient.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = gradient
  g.fillRect(0, 0, 64, 64)
  return new THREE.CanvasTexture(canvas)
}
