import { describe, expect, it } from 'vitest'
import { openSecret, sealSecret } from './secret-box.server'

const MASTER = 'test-master-secret-with-enough-entropy'

describe('secret box', () => {
  it('opens what it sealed', () => {
    const sealed = sealSecret('AIzaSyExampleKey1234', MASTER, 'gemini-api-key')
    expect(sealed.startsWith('v1.')).toBe(true)
    expect(sealed).not.toContain('AIzaSyExampleKey1234')
    expect(openSecret(sealed, MASTER, 'gemini-api-key')).toBe('AIzaSyExampleKey1234')
  })

  it('uses a fresh IV each time', () => {
    expect(sealSecret('same', MASTER, 'p')).not.toBe(sealSecret('same', MASTER, 'p'))
  })

  it('refuses a tampered value, another purpose or another master secret', () => {
    const sealed = sealSecret('secret', MASTER, 'gemini-api-key')
    const parts = sealed.split('.')
    const flipped = parts[3].startsWith('A') ? `B${parts[3].slice(1)}` : `A${parts[3].slice(1)}`
    expect(openSecret([parts[0], parts[1], parts[2], flipped].join('.'), MASTER, 'gemini-api-key')).toBeNull()
    expect(openSecret(sealed, MASTER, 'other-purpose')).toBeNull()
    expect(openSecret(sealed, 'a-different-master-secret', 'gemini-api-key')).toBeNull()
    expect(openSecret('garbage', MASTER, 'gemini-api-key')).toBeNull()
  })
})
