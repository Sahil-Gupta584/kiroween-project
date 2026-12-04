import { ensureSession } from '#/lib/auth.functions'
import { env } from '#/lib/env'
import {
  checkGeminiKey,
  markGeminiKeyVerified,
  removeGeminiKey,
  saveGeminiKey,
  storedKeyStatus,
  userGeminiKey,
} from '#/lib/ai/gemini-key.server'
import type { AiKeyView } from './ai-key'

async function viewFor(userId: string): Promise<AiKeyView> {
  const status = await storedKeyStatus(userId)
  return {
    state: status.state,
    last4: status.state === 'none' ? null : status.last4,
    verifiedAt: status.state === 'connected' ? status.verifiedAt.toISOString() : null,
    sharedKeyAvailable: Boolean(env.GEMINI_API_KEY),
  }
}

export async function getAiKeyImpl(): Promise<AiKeyView> {
  const session = await ensureSession()
  return viewFor(session.user.id)
}

// Checked with Google before it's stored, so a typo fails here instead of at the first meal.
export async function saveAiKeyImpl(apiKey: string): Promise<AiKeyView> {
  const session = await ensureSession()
  const check = await checkGeminiKey(apiKey)
  if (!check.ok) throw new Error(check.reason)
  try {
    await saveGeminiKey(session.user.id, apiKey)
  } catch (error) {
    console.error('[ai-key] saving the key failed:', error)
    throw new Error('The key is valid but could not be saved. Try again.')
  }
  return viewFor(session.user.id)
}

export async function testAiKeyImpl(): Promise<AiKeyView> {
  const session = await ensureSession()
  const apiKey = await userGeminiKey(session.user.id)
  if (!apiKey) throw new Error('No readable key is saved. Add your key again.')
  const check = await checkGeminiKey(apiKey)
  if (!check.ok) throw new Error(check.reason)
  await markGeminiKeyVerified(session.user.id)
  return viewFor(session.user.id)
}

export async function removeAiKeyImpl(): Promise<AiKeyView> {
  const session = await ensureSession()
  await removeGeminiKey(session.user.id)
  return viewFor(session.user.id)
}
