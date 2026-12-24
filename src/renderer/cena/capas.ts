import * as THREE from 'three'
import type { Cover, Project } from '../../shared/types'

function seeded(text: string) {
  let state = 17
  for (const char of text) state = (state * 31 + char.codePointAt(0)!) >>> 0
  return () => ((state = (state * 1664525 + 1013904223) >>> 0) / 4294967296)
}

export function drawPattern(g: CanvasRenderingContext2D, w: number, h: number, cover: Cover, seed: string) {
  const next = seeded(seed)
  g.save()
  g.strokeStyle = cover.accent
  g.fillStyle = cover.accent
  g.lineWidth = w / 110
  g.globalAlpha = 0.6
  if (cover.pattern === 'circuito')
    for (let i = 0; i < 13; i++) {
      let [x, y] = [next() * w, next() < 0.5 ? 0 : h]
      const direction = y ? -1 : 1
      g.beginPath()
      g.moveTo(x, y)
      for (let k = 0; k < 4; k++) {
        y += direction * h * (0.05 + next() * 0.09)
        g.lineTo(x, y)
        const shift = (next() < 0.5 ? -1 : 1) * w * 0.07
        x += shift
        y += direction * Math.abs(shift)
        g.lineTo(x, y)
      }
      g.stroke()
      g.beginPath()
      g.arc(x, y, w / 50, 0, 7)
      g.fill()
    }
  if (cover.pattern === 'orbita')
    for (let i = 0; i < 6; i++) {
      g.beginPath()
      g.ellipse(w / 2, h * 0.42, w * (0.15 + i * 0.09), w * (0.07 + i * 0.055), next() * 3, 0, 7)
      g.stroke()
    }
  if (cover.pattern === 'laminas')
    for (let i = 0; i < 12; i++) {
      g.globalAlpha = 0.12 + next() * 0.4
      g.beginPath()
      const x = (i / 11) * w * 1.3 - w * 0.2
      g.moveTo(x, h)
      g.lineTo(x + w * 0.35, 0)
      g.lineTo(x + w * 0.4, 0)
      g.lineTo(x + w * 0.09, h)
      g.fill()
    }
  if (cover.pattern === 'malha')
    for (let y = 0; y < 9; y++)
      for (let x = 0; x < 7; x++) {
        g.globalAlpha = 0.15 + next() * 0.5
        g.strokeRect((x / 7) * w + 3, (y / 9) * h + 3, w / 7 - 6, h / 9 - 6)
      }
  if (cover.pattern === 'pulso')
    for (let i = 0; i < 9; i++) {
      g.globalAlpha = 0.2 + i * 0.07
      g.beginPath()
      for (let x = 0; x <= w; x += 4) {
        const bump = Math.exp(-(((x - w * 0.5) / (w * 0.16)) ** 2)) * h * 0.2
        g.lineTo(x, h * (0.25 + i * 0.07) - bump * Math.abs(Math.sin(x * 0.06 + i)))
      }
      g.stroke()
    }
  if (cover.pattern === 'escala')
    for (let i = 0; i < 90; i++) {
      const angle = (i / 90) * Math.PI * 2
      const [a, b] = [w * 0.3, w * (i % 5 ? 0.34 : 0.41)]
      g.beginPath()
      g.moveTo(w / 2 + Math.cos(angle) * a, h * 0.42 + Math.sin(angle) * a)
      g.lineTo(w / 2 + Math.cos(angle) * b, h * 0.42 + Math.sin(angle) * b)
      g.stroke()
    }
  g.restore()
}

export function drawCover(canvas: HTMLCanvasElement, project: Pick<Project, 'id' | 'name' | 'cover'>, image: CanvasImageSource | null, label = true) {
  const { width: w, height: h } = canvas
  const g = canvas.getContext('2d')!
  const { cover } = project
  const gradient = g.createLinearGradient(0, 0, w, h)
  gradient.addColorStop(0, cover.color)
  gradient.addColorStop(1, '#0c0e11')
  g.fillStyle = gradient
  g.fillRect(0, 0, w, h)
  if (image) {
    const source = image as HTMLImageElement
    const scale = Math.max(w / source.width, h / source.height)
    g.drawImage(source, (w - source.width * scale) / 2, (h - source.height * scale) / 2, source.width * scale, source.height * scale)
  } else {
    drawPattern(g, w, h, cover, project.id)
    g.fillStyle = cover.accent
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.font = `700 ${w * 0.36}px "Chakra Petch", "Segoe UI Emoji", sans-serif`
    g.shadowColor = 'rgba(0,0,0,.8)'
    g.shadowBlur = w * 0.06
    g.fillText(cover.icon, w / 2, h * 0.42)
    g.shadowBlur = 0
  }
  if (!label) return
  g.fillStyle = 'rgba(8,10,13,.88)'
  g.fillRect(0, h * 0.77, w, h * 0.23)
  g.fillStyle = cover.accent
  g.fillRect(0, h * 0.77, w, h * 0.012)
  g.fillStyle = '#f2f5f7'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  let size = w * 0.125
  g.font = `600 ${size}px "Chakra Petch", sans-serif`
  const words = project.name.split(' ')
  let lines = [project.name]
  if (g.measureText(project.name).width > w * 0.9 && words.length > 1) {
    const half = Math.ceil(words.length / 2)
    lines = [words.slice(0, half).join(' '), words.slice(half).join(' ')]
    size = w * 0.1
  }
  const widest = () => Math.max(...lines.map((line) => g.measureText(line).width))
  g.font = `600 ${size}px "Chakra Petch", sans-serif`
  while (widest() > w * 0.9 && size > 8) g.font = `600 ${--size}px "Chakra Petch", sans-serif`
  lines.forEach((line, i) => g.fillText(line, w / 2, h * 0.885 + (i - (lines.length - 1) / 2) * size * 1.1))
}

export function coverTexture(project: Project, done: () => void) {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 320
  drawCover(canvas, project, null)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  if (project.cover.image) {
    const image = new Image()
    image.onload = () => {
      drawCover(canvas, project, image)
      texture.needsUpdate = true
      done()
    }
    image.src = `/_anexo/${project.cover.image}`
  }
  return texture
}
