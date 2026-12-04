import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import * as server from './ai-key.server'

export type AiKeyView = {
  state: 'none' | 'connected' | 'unreadable'
  last4: string | null
  verifiedAt: string | null
  // The server has its own GEMINI_API_KEY that users without a key can fall back to.
  sharedKeyAvailable: boolean
}

// Google AI Studio keys are ~39 characters; allow some slack for format changes but reject
// pasted junk, whitespace and anything that could smuggle extra data.
const apiKeySchema = z
  .string()
  .trim()
  .min(20, 'That looks too short for a Google AI Studio key.')
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/, 'A key contains only letters, numbers, - and _.')

export const getAiKey = createServerFn({ method: 'GET' }).handler(async () => server.getAiKeyImpl())

export const saveAiKey = createServerFn({ method: 'POST' })
  .validator((data: { apiKey: string }) => z.object({ apiKey: apiKeySchema }).parse(data))
  .handler(async ({ data }) => server.saveAiKeyImpl(data.apiKey))

export const testAiKey = createServerFn({ method: 'POST' }).handler(async () =>
  server.testAiKeyImpl(),
)

export const removeAiKey = createServerFn({ method: 'POST' }).handler(async () =>
  server.removeAiKeyImpl(),
)
