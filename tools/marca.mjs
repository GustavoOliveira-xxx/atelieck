import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'

const root = join(import.meta.dirname, '..')
const source = join(root, 'assets', 'referencias')
const out = join(root, 'assets', 'marca')
mkdirSync(out, { recursive: true })

async function pixels(path) {
  const { data, info } = await sharp(path).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

const png = ({ data, width, height }) => sharp(data, { raw: { width, height, channels: 4 } })

const face = await pixels(join(source, '02_Rosto_WarloCKs.webp'))
const stack = [0, face.width - 1, (face.height - 1) * face.width, face.height * face.width - 1]
const seen = new Uint8Array(face.width * face.height)
while (stack.length) {
  const i = stack.pop()
  if (seen[i]) continue
  const lum = Math.min(face.data[i * 4], face.data[i * 4 + 1], face.data[i * 4 + 2])
  if (lum < 60) continue
  seen[i] = 1
  face.data[i * 4 + 3] = lum > 235 ? 0 : 255 - lum
  if (lum <= 235) face.data.fill(0, i * 4, i * 4 + 3)
  const x = i % face.width
  if (x) stack.push(i - 1)
  if (x < face.width - 1) stack.push(i + 1)
  if (i >= face.width) stack.push(i - face.width)
  if (i < face.width * (face.height - 1)) stack.push(i + face.width)
}
const icon = await png(face).trim().resize(256, 256, { fit: 'contain', background: '#0000' }).png().toBuffer()
await sharp(icon).toFile(join(out, 'icone.png'))
await sharp(icon).resize(32, 32).toFile(join(out, 'bandeja.png'))
await sharp(icon).resize(64, 64).toFile(join(out, 'bandeja@2x.png'))

const sizes = [16, 24, 32, 48, 64, 128, 256]
const images = await Promise.all(sizes.map((size) => sharp(icon).resize(size, size).png().toBuffer()))
const header = Buffer.alloc(6 + 16 * sizes.length)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(sizes.length, 4)
let offset = header.length
images.forEach((image, i) => {
  const at = 6 + i * 16
  header[at] = header[at + 1] = sizes[i] % 256
  header.writeUInt16LE(1, at + 4)
  header.writeUInt16LE(32, at + 6)
  header.writeUInt32LE(image.length, at + 8)
  header.writeUInt32LE(offset, at + 12)
  offset += image.length
})
writeFileSync(join(out, 'icone.ico'), Buffer.concat([header, ...images]))

const emblem = await pixels(join(source, '01_Emblema_Atelie_CK.png'))
const label = new Int32Array(emblem.width * emblem.height)
let next = 0
for (let start = 0; start < label.length; start++) {
  if (label[start] || emblem.data[start * 4 + 3] < 8) continue
  next++
  const region = [start]
  label[start] = next
  for (let k = 0; k < region.length; k++) {
    const i = region[k]
    for (const j of [i - 1, i + 1, i - emblem.width, i + emblem.width])
      if (j >= 0 && j < label.length && !label[j] && emblem.data[j * 4 + 3] >= 8) (label[j] = next), region.push(j)
  }
  if (region.length < 160) for (const i of region) emblem.data[i * 4 + 3] = 0
}
await png(emblem).trim().resize(640, 640, { fit: 'inside' }).webp({ quality: 90 }).toFile(join(out, 'emblema.webp'))
