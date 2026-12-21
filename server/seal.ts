import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
// Settings and script source can contain credentials. Authenticate the row
// identity too. Message history remains searchable, in the private data volume.
export function seal(key: Buffer, purpose: string, value: string): Buffer {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(purpose))
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted])
}

export function open(key: Buffer, purpose: string, value: unknown): string {
  if (!(value instanceof Uint8Array)) throw new Error('Missing encrypted data')
  const cipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12))
  cipher.setAAD(Buffer.from(purpose))
  cipher.setAuthTag(value.subarray(12, 28))
  return Buffer.concat([cipher.update(value.subarray(28)), cipher.final()]).toString('utf8')
}
