import { timingSafeEqual } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { createFileRoute } from '@tanstack/react-router'
import { env } from '#/lib/env'
import { checkAllActiveChallenges } from '#/lib/health/health-check.server'

// Daily sick-day check (schedule in vercel.json). Vercel sends
// `Authorization: Bearer <CRON_SECRET>`; anything else is refused, because each run can send
// verifier-paid transactions.
function authorized(request: Request): boolean {
  if (!env.CRON_SECRET) return false
  const expected = Buffer.from(`Bearer ${env.CRON_SECRET}`)
  const received = Buffer.from(request.headers.get('authorization') ?? '')
  return expected.length === received.length && timingSafeEqual(expected, received)
}

export const Route = createFileRoute('/api/cron/health-check')({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        if (!authorized(request)) {
          if (!env.CRON_SECRET) console.error('[cron] CRON_SECRET is not set; refusing to run.')
          return new Response('Unauthorized', { status: 401 })
        }
        try {
          const summary = await checkAllActiveChallenges()
          console.info('[cron] health check finished:', summary)
          return Response.json(summary)
        } catch (error) {
          console.error('[cron] health check failed:', error)
          return Response.json({ error: (error as Error).message }, { status: 500 })
        }
      },
    },
  },
})
