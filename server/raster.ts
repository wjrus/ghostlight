import { crc32 } from 'node:zlib'

export const uploadFormats = [
  { extension: 'png', mime: 'image/png', valid: png },
  { extension: 'jpg', mime: 'image/jpeg', valid: jpeg },
  { extension: 'webp', mime: 'image/webp', valid: webp },
]

// The browser re-encodes pasted images. Check the container and dimensions
// independently here without decompressing untrusted pixels on the server.
function dimensions(width: number, height: number) {
  return width > 0 && height > 0 && width <= 8192 && height <= 8192 && width * height <= 24_000_000
}

function png(data: Buffer) {
  if (
    data.length < 57 ||
    data.toString('hex', 0, 8) !== '89504e470d0a1a0a' ||
    data.readUInt32BE(8) !== 13 ||
    data.toString('latin1', 12, 16) !== 'IHDR' ||
    !dimensions(data.readUInt32BE(16), data.readUInt32BE(20))
  )
    return false
  let pixels = false
  for (let p = 8; p + 12 <= data.length;) {
    const size = data.readUInt32BE(p)
    const type = data.toString('latin1', p + 4, p + 8)
    const end = p + 8 + size
    if (end + 4 > data.length || crc32(data.subarray(p + 4, end)) !== data.readUInt32BE(end))
      return false
    if (type === 'IDAT' && size) pixels = true
    if (type === 'IEND') return pixels && !size && end + 4 === data.length
    p = end + 4
  }
  return false
}

function jpeg(data: Buffer) {
  const end = data.length - 2
  if (end < 4 || data.readUInt16BE(0) !== 0xffd8 || data.readUInt16BE(end) !== 0xffd9) return false
  let frame = false
  for (let p = 2; p + 4 <= end && data[p] === 0xff;) {
    const marker = data[p + 1]
    const size = data.readUInt16BE(p + 2)
    if (size < 2 || p + 2 + size > end) return false
    if (marker >= 0xc0 && marker <= 0xc2) {
      if (size < 11 || !dimensions(data.readUInt16BE(p + 7), data.readUInt16BE(p + 5))) return false
      frame = true
    }
    p += size + 2
    if (marker === 0xda) return frame && size >= 8 && p < end // Start of scan
  }
  return false
}

function webp(data: Buffer) {
  if (
    data.length < 25 ||
    data.toString('latin1', 0, 4) !== 'RIFF' ||
    data.readUInt32LE(4) !== data.length - 8 ||
    data.toString('latin1', 8, 12) !== 'WEBP'
  )
    return false
  for (let p = 12; p + 8 <= data.length;) {
    const type = data.toString('latin1', p, p + 4)
    const size = data.readUInt32LE(p + 4)
    const end = p + 8 + size + (size & 1)
    if (end > data.length) return false
    const chunk = data.subarray(p + 8, p + 8 + size)
    if (type === 'VP8 ' && size > 10 && chunk.readUIntBE(3, 3) === 0x9d012a)
      return (
        end === data.length &&
        dimensions(chunk.readUInt16LE(6) & 0x3fff, chunk.readUInt16LE(8) & 0x3fff)
      )
    if (type === 'VP8L' && size > 5 && chunk[0] === 0x2f) {
      const packed = chunk.readUInt32LE(1)
      return (
        end === data.length && dimensions((packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1)
      )
    }
    if (type === 'VP8X') {
      if (size !== 10 || !dimensions(chunk.readUIntLE(4, 3) + 1, chunk.readUIntLE(7, 3) + 1))
        return false
    } else if (type !== 'ALPH' && type !== 'ICCP') return false
    p = end
  }
  return false
}

// GIF is preview-only. Walk the block lengths without decompressing frames
// and bound animation work as well as the dimensions of the logical screen.
function gif(data: Buffer) {
  if (data.length < 26 || !/^GIF8[79]a$/.test(data.toString('latin1', 0, 6))) return false
  const width = data.readUInt16LE(6)
  const height = data.readUInt16LE(8)
  if (!dimensions(width, height)) return false
  const palette = (flags: number) => (flags & 128 ? 6 << (flags & 7) : 0)
  let cursor = 13 + palette(data[10])
  let frames = 0
  while (cursor < data.length) {
    const block = data[cursor++]
    if (block === 0x3b) return frames > 0 && cursor === data.length
    if (block === 0x21)
      cursor++ // Extension label
    else if (block === 0x2c && cursor + 10 <= data.length) {
      const w = data.readUInt16LE(cursor + 4)
      const h = data.readUInt16LE(cursor + 6)
      if (
        !w ||
        !h ||
        data.readUInt16LE(cursor) + w > width ||
        data.readUInt16LE(cursor + 2) + h > height
      )
        return false
      frames++
      if (frames > 500 || frames * width * height > 128_000_000) return false
      cursor += 10 + palette(data[cursor + 8]) // Descriptor, optional palette and code size
    } else return false
    while (cursor < data.length && data[cursor]) cursor += data[cursor] + 1
    cursor++
  }
  return false
}

export function validPreviewImage(data: Buffer, mime: string) {
  if (mime === 'image/gif') return gif(data)
  return uploadFormats.some((format) => format.mime === mime && format.valid(data))
}
