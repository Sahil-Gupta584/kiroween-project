import { Link, createFileRoute } from '@tanstack/react-router'
import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { getSleepPage } from '#/lib/server/health'
import type { SleepPageView } from '#/lib/server/health'
import {
  ConnectGoogleHealthCard,
  LastNightCard,
  OvernightVitalsCard,
  SampleDataBadge,
  SleepAveragesCard,
  SleepWeekChart,
  StageTrendCard,
} from '#/components/health/sleep-view'

export const Route = createFileRoute('/_protected/dashboard/sleep')({
  component: SleepPage,
})

function latestNight(nights: SleepPageView['nights']) {
  return [...nights].sort((a, b) => (a.endTime < b.endTime ? 1 : -1))[0]
}

function SleepPage() {
  const [view, setView] = useState<SleepPageView | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setView(await getSleepPage())
      setError(null)
    } catch (cause) {
      console.error('[sleep] page load failed:', cause)
      setError('Your sleep data could not be loaded. Refresh to try again.')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="space-y-5">
      <Link
        to="/dashboard"
        className="inline-flex items-center gap-1 text-sm font-bold text-[#5a6678] hover:text-[#2b66f2]"
      >
        <ArrowLeft className="size-4" aria-hidden="true" /> Dashboard
      </Link>
      <h1 className="font-display text-3xl font-extrabold tracking-tight text-[#0d1b2a]">
        Sleep
      </h1>

      {error ? (
        <p role="alert" className="field-error">
          {error}
        </p>
      ) : !view ? (
        <p className="text-muted">Loading your sleep…</p>
      ) : (
        <>
          {!view.connected ? <ConnectGoogleHealthCard /> : null}
          {view.source === 'sample' ? <SampleDataBadge /> : null}
          {view.error ? (
            <p
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700"
            >
              {view.error}
            </p>
          ) : null}
          {view.source && !view.error ? (
            <>
              <LastNightCard night={latestNight(view.nights)} />
              {view.today ? <OvernightVitalsCard vitals={view.vitals} today={view.today} /> : null}
              <SleepWeekChart nights={view.nights} />
              <StageTrendCard nights={view.nights} />
              <SleepAveragesCard nights={view.nights} />
            </>
          ) : null}
        </>
      )}
    </div>
  )
}
