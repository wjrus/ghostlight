import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import { promisify } from 'node:util'
import { gzip, gunzip } from 'node:zlib'
import { check, HttpError, string } from './validation.ts'

// Version 1 fixes all work factors and field lengths. No untrusted cost,
// compression or encryption parameters are accepted from an archive.
const magic = Buffer.from('GHOSTLIGHT1')
// Older archives authenticate their original eight-byte prefix as part of
// the header. Never substitute the new prefix when reading an existing file.
const legacyMagic = Buffer.from('4550494357454231', 'hex')
const saltSize = 16
const nonceSize = 12
const tagSize = 16
const compress = promisify(gzip)
const expand = promisify(gunzip)
export const maxPlain = 48 * 1024 * 1024
export const tooLarge = 'Backup too large. Try a settings-only backup.'
export const badFile = 'Check the backup file and its passphrase.'

function derive(phrase: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(phrase, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 ** 2 }, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

export function passphrase(raw: unknown) {
  const value = string(raw, 'backup passphrase', 512)
  check([...value.trim()].length >= 16, 'Use at least 16 characters for your backup passphrase.')
  return value
}

export async function encryptBackup(plain: Buffer, phrase: string, limit: number) {
  check(plain.length <= maxPlain, tooLarge, 413)
  const compressed = await compress(plain, { level: 5 })
  check(compressed.length + magic.length + saltSize + nonceSize + tagSize <= limit, tooLarge, 413)
  const salt = randomBytes(saltSize)
  const nonce = randomBytes(nonceSize)
  const header = Buffer.concat([magic, salt, nonce])
  const key = await derive(phrase, salt)
  try {
    const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: tagSize })
    cipher.setAAD(header)
    const data = cipher.update(compressed)
    return Buffer.concat([header, data, cipher.final(), cipher.getAuthTag()])
  } finally {
    key.fill(0)
    compressed.fill(0)
  }
}

export async function decryptBackup(file: Buffer, phrase: string) {
  const prefix = [magic, legacyMagic].find((value) => file.subarray(0, value.length).equals(value))
  check(prefix, badFile)
  const header = file.subarray(0, prefix.length + saltSize + nonceSize)
  check(file.length > header.length + tagSize, badFile)
  const salt = header.subarray(prefix.length, prefix.length + saltSize)
  const key = await derive(phrase, salt)
  try {
    const cipher = createDecipheriv('aes-256-gcm', key, header.subarray(-nonceSize), {
      authTagLength: tagSize,
    })
    cipher.setAAD(header)
    cipher.setAuthTag(file.subarray(-tagSize))
    const compressed = cipher.update(file.subarray(header.length, -tagSize))
    // Authenticate the entire payload before decompressing or parsing.
    cipher.final()
    return await expand(compressed, { maxOutputLength: maxPlain })
  } catch {
    throw new HttpError(400, badFile)
  } finally {
    key.fill(0)
  }
}
