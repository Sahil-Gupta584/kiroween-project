import { eq } from 'drizzle-orm'
import { db, userAiKey } from '#/db.server'
import { env } from '#/lib/env'
import { openSecret, sealSecret } from '#/lib/crypto/secret-box.server'

// Server-only. Each user's own Google AI Studio key for meal estimates.

const PURPOSE = 'gemini-api-key'
const MODELS_URL = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1'
export const GEMINI_KEY_PAGE = 'https://aistudio.google.com/apikey'

export type GeminiKeyCheck = { ok: true } | { ok: false; reason: string }

// Lists one model: cheap, needs no quota for generation, and fails exactly when the key can't
// be used (invalid, revoked, or the Generative Language API isn't enabled for its project).
export async function checkGeminiKey(apiKey: string): Promise<GeminiKeyCheck> {
  let response: Response
  try {
    response = await fetch(MODELS_URL, {
      headers: { 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(15_000),
    })
  } catch (error) {
    console.error('[ai-key] could not reach Google to check the key:', error)
    return { ok: false, reason: 'Could not reach Google to check the key. Try again.' }
  }
  if (response.ok) return { ok: true }
  const text = await response.text()
  console.error(`[ai-key] key check returned ${response.status}:`, text.slice(0, 300))
  if (response.status === 400 || response.status === 401) {
    return { ok: false, reason: 'Google says this key is not valid. Copy it again from AI Studio.' }
  }
  if (response.status === 403) {
    return {
      ok: false,
      reason:
        'Google refused this key. It may be restricted, or the Gemini API is not enabled for its project.',
    }
  }
  if (response.status === 429) {
    return { ok: false, reason: 'Google is rate limiting this key right now. Try again in a minute.' }
  }
  return { ok: false, reason: `Google returned an error (${response.status}). Try again.` }
}

export type StoredKeyStatus =
  | { state: 'none' }
  | { state: 'connected'; last4: string; verifiedAt: Date }
  // Sealed under an older BETTER_AUTH_SECRET; the user has to add it again.
  | { state: 'unreadable'; last4: string }

async function storedRow(userId: string) {
  return db.query.userAiKey.findFirst({ where: eq(userAiKey.userId, userId) })
}

export async function storedKeyStatus(userId: string): Promise<StoredKeyStatus> {
  const row = await storedRow(userId)
  if (!row) return { state: 'none' }
  if (openSecret(row.sealedKey, env.BETTER_AUTH_SECRET, PURPOSE) === null) {
    return { state: 'unreadable', last4: row.last4 }
  }
  return { state: 'connected', last4: row.last4, verifiedAt: row.verifiedAt }
}

export async function saveGeminiKey(userId: string, apiKey: string): Promise<void> {
  const values = {
    sealedKey: sealSecret(apiKey, env.BETTER_AUTH_SECRET, PURPOSE),
    last4: apiKey.slice(-4),
    verifiedAt: new Date(),
  }
  await db
    .insert(userAiKey)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: userAiKey.userId, set: values })
}

export async function removeGeminiKey(userId: string): Promise<void> {
  await db.delete(userAiKey).where(eq(userAiKey.userId, userId))
}

export async function markGeminiKeyVerified(userId: string): Promise<void> {
  await db.update(userAiKey).set({ verifiedAt: new Date() }).where(eq(userAiKey.userId, userId))
}

export async function userGeminiKey(userId: string): Promise<string | null> {
  const row = await storedRow(userId)
  return row ? openSecret(row.sealedKey, env.BETTER_AUTH_SECRET, PURPOSE) : null
}

// The user's own key wins. The operator's GEMINI_API_KEY, if set, is a shared fallback for demos.
export type GeminiKeySource = 'user' | 'server' | null

export async function resolveGeminiKey(
  userId: string,
): Promise<{ apiKey: string; source: 'user' | 'server' } | null> {
  const own = await userGeminiKey(userId)
  if (own) return { apiKey: own, source: 'user' }
  if (env.GEMINI_API_KEY) return { apiKey: env.GEMINI_API_KEY, source: 'server' }
  return null
}
