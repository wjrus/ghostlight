import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { check, string } from './validation.ts'

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      64,
      { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 ** 2 },
      (error, result) => {
        if (error) reject(error)
        else resolve(result)
      },
    )
  })
}

export async function passwordHash(value: unknown): Promise<string> {
  const password = string(value, 'password', 512)
  check([...password].length >= 12, 'Use at least 12 characters for the new password.')
  const salt = randomBytes(16)
  return salt.toString('hex') + ':' + (await derive(password, salt)).toString('hex')
}

export async function verifyPassword(value: unknown, stored: string): Promise<boolean> {
  const [salt, digest] = stored.split(':')
  const actual = await derive(string(value, 'password', 512), Buffer.from(salt, 'hex'))
  return timingSafeEqual(actual, Buffer.from(digest, 'hex'))
}
