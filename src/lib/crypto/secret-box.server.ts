import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { Buffer } from 'node:buffer'

// Encrypts user secrets (their own AI API keys) at rest with AES-256-GCM. The key is derived from
// BETTER_AUTH_SECRET with HKDF, so no extra env var is needed; `purpose` separates keys for
// different uses. Rotating BETTER_AUTH_SECRET makes stored secrets unreadable: callers treat a
// failed decrypt as "not set" and ask the user to add the secret again.

const VERSION = 'v1'

function keyFor(masterSecret: string, purpose: string): Buffer {
  if (!masterSecret) throw new Error('BETTER_AUTH_SECRET is not set; secrets cannot be stored.')
  return Buffer.from(hkdfSync('sha256', masterSecret, 'stakefit-secret-box', purpose, 32))
}

// Output: "v1.<iv>.<tag>.<ciphertext>", each part base64url.
export function sealSecret(plaintext: string, masterSecret: string, purpose: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', keyFor(masterSecret, purpose), iv)
  // The purpose is authenticated too, so a sealed value can't be replayed for another use.
  cipher.setAAD(Buffer.from(purpose))
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return [VERSION, iv, cipher.getAuthTag(), ciphertext]
    .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
    .join('.')
}

// Returns null when the value was tampered with, sealed for another purpose, or sealed under a
// different master secret.
export function openSecret(sealed: string, masterSecret: string, purpose: string): string | null {
  const [version, iv, tag, ciphertext] = sealed.split('.')
  if (version !== VERSION || !iv || !tag || !ciphertext) return null
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      keyFor(masterSecret, purpose),
      Buffer.from(iv, 'base64url'),
    )
    decipher.setAAD(Buffer.from(purpose))
    decipher.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertext, 'base64url')),
      decipher.final(),
    ]).toString('utf8')
  } catch {
    return null
  }
}
