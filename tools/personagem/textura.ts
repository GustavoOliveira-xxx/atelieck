import * as THREE from 'three'
import { ATLAS, type Region } from './malha'

export const REGIONS = {
  torso: [0, 0, 1024, 1024],
  cabeca: [1024, 0, 1024, 512],
  braco: [1024, 512, 512, 512],
  antebraco: [1536, 512, 512, 512],
  coxa: [0, 1024, 512, 1024],
  canela: [512, 1024, 512, 1024],
  painel: [1024, 1024, 512, 512],
  liso: [1536, 1024, 512, 512]
} satisfies Record<string, Region>

type Point = [number, number]

function random(seed: number) {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 4294967296
  }
}

function canvas() {
  const element = document.createElement('canvas')
  element.width = element.height = ATLAS
  return { element, g: element.getContext('2d', { willReadFrequently: true })! }
}

const DIRECTIONS: Point[] = [[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]]

function circuits(width: number, height: number, cell: number, seed: number, density: number, taken: Set<string>, mask: (x: number, y: number) => boolean) {
  const next = random(seed)
  const [cols, rows] = [Math.floor(width / cell), Math.floor(height / cell)]
  const paths: { points: Point[]; end: boolean }[] = []
  const free = (x: number, y: number) => x >= 1 && y >= 1 && x < cols && y < rows && !taken.has(`${x},${y}`) && mask((x * cell) / width, (y * cell) / height)
  for (let n = 0; n < density; n++) {
    let x = 1 + Math.floor(next() * (cols - 1))
    let y = 1 + Math.floor(next() * (rows - 1))
    if (!free(x, y)) continue
    let direction = next() < 0.72 ? (next() < 0.5 ? 0 : 4) : Math.floor(next() * 8)
    const points: Point[] = [[x, y]]
    const cells = [`${x},${y}`]
    const length = 5 + Math.floor(next() * 16)
    for (let step = 0; step < length; step++) {
      if (next() < 0.26) direction = (direction + (next() < 0.5 ? 1 : 7)) % 8
      const [dx, dy] = DIRECTIONS[direction]
      if (!free(x + dx, y + dy) || (dx && dy && (taken.has(`${x + dx},${y}`) || taken.has(`${x},${y + dy}`)))) {
        direction = (direction + (next() < 0.5 ? 1 : 7)) % 8
        continue
      }
      x += dx
      y += dy
      points.push([x, y])
      cells.push(`${x},${y}`)
    }
    if (points.length < 4) continue
    for (const id of cells) {
      const [cx, cy] = id.split(',').map(Number)
      for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) taken.add(`${cx + ox},${cy + oy}`)
    }
    paths.push({ points: points.map(([px, py]) => [px * cell, py * cell]), end: next() < 0.45 })
  }
  return paths
}

export function paint() {
  const color = canvas()
  const surface = canvas()
  const glow = canvas()
  const height = canvas()
  color.g.fillStyle = '#23272c'
  color.g.fillRect(0, 0, ATLAS, ATLAS)
  surface.g.fillStyle = 'rgb(255,112,190)'
  surface.g.fillRect(0, 0, ATLAS, ATLAS)
  glow.g.fillStyle = '#000'
  glow.g.fillRect(0, 0, ATLAS, ATLAS)
  height.g.fillStyle = '#808080'
  height.g.fillRect(0, 0, ATLAS, ATLAS)
  const next = random(77)
  for (let i = 0; i < 5200; i++) {
    const [x, y, s] = [next() * ATLAS, next() * ATLAS, 6 + next() * 40]
    color.g.fillStyle = next() < 0.5 ? 'rgba(12,14,17,.10)' : 'rgba(94,104,114,.05)'
    color.g.fillRect(x, y, s * 2.4, s * 0.5)
    surface.g.fillStyle = next() < 0.5 ? 'rgba(255,150,190,.10)' : 'rgba(255,80,190,.10)'
    surface.g.fillRect(x, y, s, s * 0.3)
  }

  const stroke = (points: Point[], width: number, closed = false) => {
    const pass = (g: CanvasRenderingContext2D, style: string, size: number) => {
      g.strokeStyle = style
      g.lineWidth = size
      g.lineJoin = 'miter'
      g.beginPath()
      points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)))
      if (closed) g.closePath()
      g.stroke()
    }
    pass(color.g, '#0b0c0e', width + 7)
    pass(height.g, '#4c4c4c', width + 7)
    pass(color.g, '#d9a02c', width)
    pass(surface.g, 'rgb(255,78,255)', width)
    pass(height.g, '#d0d0d0', width - 1)
    pass(glow.g, 'rgba(120,74,10,.55)', width - 2)
  }
  const dot = (x: number, y: number, r: number, cyan: boolean) => {
    const disc = (g: CanvasRenderingContext2D, style: string, size: number) => {
      g.fillStyle = style
      g.beginPath()
      g.arc(x, y, size, 0, Math.PI * 2)
      g.fill()
    }
    disc(color.g, '#d9a02c', r)
    disc(surface.g, 'rgb(255,78,255)', r)
    disc(height.g, '#d0d0d0', r)
    disc(color.g, cyan ? '#2fd0f5' : '#14171a', r * 0.6)
    disc(surface.g, 'rgb(255,70,60)', r * 0.6)
    disc(glow.g, cyan ? '#14aee0' : '#000', r * 0.6)
  }
  const groove = (points: Point[], width = 6) => {
    for (const [g, style] of [[color.g, '#0a0b0d'], [height.g, '#303030']] as const) {
      g.strokeStyle = style
      g.lineWidth = width
      g.beginPath()
      points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)))
      g.stroke()
    }
  }

  const panel = (
    name: keyof typeof REGIONS, lines: { points: Point[]; width?: number; closed?: boolean; groove?: boolean }[], dots: [number, number, number, boolean][],
    options: { cell: number; density: number; seed: number; mirror: 'centro' | 'quartos' | 'nenhum'; width: number; mask?: (x: number, y: number) => boolean }
  ) => {
    const [ox, oy, w, h] = REGIONS[name]
    const span = options.mirror === 'centro' ? w / 2 : w
    const taken = new Set<string>()
    const mark = (x: number, y: number) => {
      const [cx, cy] = [Math.round(x / options.cell), Math.round(y / options.cell)]
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) taken.add(`${cx + a},${cy + b}`)
    }
    for (const line of lines)
      line.points.forEach(([x, y], i) => {
        const [px, py] = line.points[i - 1] ?? (line.closed ? line.points[line.points.length - 1] : [x, y])
        for (let s = 0; s <= 24; s++) mark((px + ((x - px) * s) / 24) * span, (py + ((y - py) * s) / 24) * h)
      })
    for (const [x, y] of dots) mark(x * span, y * h)
    const paths = circuits(span, h, options.cell, options.seed, options.density, taken, options.mask ?? (() => true))
    const sides = options.mirror === 'centro' ? [false, true] : [false]
    for (const flip of sides) {
      const place = ([x, y]: Point): Point => [ox + (flip ? w - x : x), oy + y]
      for (const line of lines) {
        const points = line.points.map(([x, y]) => place([x * span, y * h]))
        if (line.groove) groove(points, line.width)
        else stroke(points, line.width ?? options.width + 2, line.closed)
      }
      for (const path of paths) {
        stroke(path.points.map(place), options.width)
        if (path.end) dot(...place(path.points[path.points.length - 1]), options.width * 1.25, next() < 0.3)
      }
      for (const [x, y, r, cyan] of dots) dot(...place([x * span, y * h]), r, cyan)
    }
  }

  panel(
    'torso',
    [
      { points: [[0.99, 0.17], [0.86, 0.2], [0.66, 0.17], [0.58, 0.25], [0.6, 0.36], [0.76, 0.42], [0.95, 0.4], [0.99, 0.37]], width: 8 },
      { points: [[0.96, 0.23], [0.84, 0.25], [0.72, 0.23], [0.68, 0.29], [0.74, 0.35], [0.9, 0.35]], width: 5 },
      { points: [[0.97, 0.47], [0.86, 0.47], [0.8, 0.52], [0.8, 0.6], [0.87, 0.68], [0.97, 0.7]], width: 6 },
      { points: [[1, 0.53], [0.88, 0.53]], groove: true }, { points: [[1, 0.58], [0.86, 0.58]], groove: true },
      { points: [[1, 0.63], [0.87, 0.63]], groove: true }, { points: [[1, 0.68], [0.88, 0.68]], groove: true },
      { points: [[0.76, 0.46], [0.66, 0.5], [0.66, 0.6], [0.74, 0.7], [0.74, 0.8]], width: 6 },
      { points: [[0.03, 0.08], [0.03, 0.8]], width: 7 },
      { points: [[0.08, 0.16], [0.24, 0.13], [0.36, 0.2], [0.34, 0.32], [0.2, 0.38], [0.09, 0.32]], width: 7, closed: true },
      { points: [[0.13, 0.2], [0.24, 0.18], [0.3, 0.23], [0.28, 0.29], [0.19, 0.32]], width: 5 },
      { points: [[0.08, 0.42], [0.2, 0.46], [0.24, 0.56], [0.1, 0.66]], width: 6 },
      { points: [[0.99, 0.78], [0.86, 0.78], [0.78, 0.84], [0.88, 0.95]], width: 8 }
    ],
    [[0.9, 0.3, 9, true], [0.24, 0.25, 9, false], [0.66, 0.55, 8, true]],
    { cell: 12.5, density: 1500, seed: 11, mirror: 'centro', width: 4.5 }
  )
  panel(
    'cabeca',
    [
      { points: [[0.99, 0.3], [0.9, 0.32], [0.82, 0.4]], width: 6 },
      { points: [[0.99, 0.42], [0.92, 0.44], [0.87, 0.5]], width: 6 },
      { points: [[0.9, 0.97], [0.9, 0.86], [0.86, 0.8]], width: 4 },
      { points: [[0.94, 0.97], [0.94, 0.88], [0.92, 0.82]], width: 4 },
      { points: [[0.67, 0.55], [0.64, 0.7], [0.68, 0.86], [0.76, 0.93]], width: 6 },
      { points: [[0.5, 0.3], [0.56, 0.42], [0.54, 0.62], [0.42, 0.7], [0.32, 0.6]], width: 6 }
    ],
    [[0.44, 0.5, 9, true]],
    { cell: 14, density: 160, seed: 5, mirror: 'centro', width: 4, mask: (x) => x < 0.6 }
  )
  panel(
    'braco',
    [{ points: [[0.5, 0.05], [0.42, 0.2], [0.42, 0.5], [0.5, 0.65], [0.5, 0.95]], width: 8 }, { points: [[0.02, 0.2], [0.18, 0.32], [0.18, 0.7], [0.06, 0.85]], width: 6 }],
    [[0.62, 0.4, 8, true]],
    { cell: 14, density: 420, seed: 21, mirror: 'nenhum', width: 5 }
  )
  panel(
    'antebraco',
    [{ points: [[0.5, 0.08], [0.58, 0.25], [0.58, 0.6], [0.5, 0.75], [0.5, 0.96]], width: 8 }, { points: [[0.4, 0.12], [0.34, 0.3], [0.4, 0.55], [0.4, 0.92]], width: 6 }, { points: [[0.8, 0.1], [0.86, 0.3], [0.8, 0.5], [0.8, 0.9]], width: 6 }],
    [[0.5, 0.5, 9, false], [0.7, 0.7, 7, true]],
    { cell: 14, density: 420, seed: 31, mirror: 'nenhum', width: 5 }
  )
  panel(
    'coxa',
    [
      { points: [[0.5, 0.02], [0.56, 0.14], [0.56, 0.6], [0.52, 0.7], [0.52, 0.98]], width: 9 },
      { points: [[0.42, 0.04], [0.42, 0.5], [0.46, 0.6], [0.46, 0.96]], width: 6 },
      { points: [[0.64, 0.1], [0.68, 0.24], [0.64, 0.8]], width: 6 },
      { points: [[0.02, 0.3], [0.1, 0.4], [0.1, 0.8]], width: 6 }, { points: [[0.9, 0.2], [0.86, 0.4], [0.9, 0.8]], width: 6 }
    ],
    [[0.72, 0.36, 12, true], [0.28, 0.36, 12, true]],
    { cell: 15, density: 520, seed: 41, mirror: 'nenhum', width: 5 }
  )
  panel(
    'canela',
    [
      { points: [[0.4, 0.1], [0.46, 0.24], [0.46, 0.94]], width: 7 }, { points: [[0.6, 0.1], [0.54, 0.24], [0.54, 0.94]], width: 7 },
      { points: [[0.74, 0.06], [0.7, 0.3], [0.74, 0.6]], width: 6 }, { points: [[0.26, 0.06], [0.3, 0.3], [0.26, 0.6]], width: 6 }
    ],
    [[0.5, 0.66, 8, true], [0.5, 0.71, 8, true], [0.5, 0.76, 8, true]],
    { cell: 15, density: 480, seed: 51, mirror: 'nenhum', width: 5 }
  )
  panel('painel', [{ points: [[0.5, 0.04], [0.5, 0.96]], width: 7 }], [], { cell: 21, density: 200, seed: 61, mirror: 'nenhum', width: 7 })

  return { color: color.element, surface: surface.element, glow: glow.element, normal: normalMap(height.g) }
}

function normalMap(source: CanvasRenderingContext2D) {
  const { data } = source.getImageData(0, 0, ATLAS, ATLAS)
  const out = canvas()
  const image = out.g.createImageData(ATLAS, ATLAS)
  const at = (x: number, y: number) => data[(((y + ATLAS) % ATLAS) * ATLAS + ((x + ATLAS) % ATLAS)) * 4] / 255
  for (let y = 0; y < ATLAS; y++)
    for (let x = 0; x < ATLAS; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * 1.5
      const dy = (at(x, y + 1) - at(x, y - 1)) * 1.5
      const inverse = 1 / Math.hypot(dx, dy, 1)
      const i = (y * ATLAS + x) * 4
      image.data[i] = (dx * inverse * 0.5 + 0.5) * 255
      image.data[i + 1] = (dy * inverse * 0.5 + 0.5) * 255
      image.data[i + 2] = (inverse * 0.5 + 0.5) * 255
      image.data[i + 3] = 255
    }
  out.g.putImageData(image, 0, 0)
  return out.element
}

export function texture(source: HTMLCanvasElement, srgb = false) {
  const map = new THREE.CanvasTexture(source)
  map.flipY = false
  map.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
  map.anisotropy = 4
  return map
}
