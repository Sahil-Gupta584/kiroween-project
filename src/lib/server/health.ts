import { createServerFn } from '@tanstack/react-start'
import type { IllnessAssessment } from '#/lib/health/illness'
import type { HealthSource, SleepNight } from '#/lib/health/types'
import * as server from './health.server'

export type SleepPageView = {
  // Google Health permissions granted. Sample data can be the source without it.
  connected: boolean
  source: HealthSource | null
  nights: SleepNight[]
  // Most recent first.
  days: IllnessAssessment[]
  error: string | null
}

export const getSleepPage = createServerFn({ method: 'GET' }).handler(async () =>
  server.getSleepPageImpl(),
)

// "Check now": runs the same sick-day check as the daily cron, for this user only.
export const checkHealthNow = createServerFn({ method: 'POST' }).handler(async () =>
  server.checkHealthNowImpl(),
)
