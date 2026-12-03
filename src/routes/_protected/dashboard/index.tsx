import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Moon } from 'lucide-react'
import { getDashboard, sweepLapsedDays } from '#/lib/server/challenges'
import type { DashboardView } from '#/lib/server/challenges'
import { DashboardView as DashboardViewComponent } from '#/components/challenge/dashboard-view'
import { buttonStyles } from '#/components/ui/button'

export const Route = createFileRoute('/_protected/dashboard/')({
  component: DashboardPage,
})

function DashboardPage() {
  const navigate = useNavigate()
  const [data, setData] = useState<DashboardView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const sweptRef = useRef(false)

  const load = useCallback(async () => {
    try {
      const result = await getDashboard()
      // No challenge yet: setup is the first screen. A saved draft resumes where the user left.
      if (!result.challenge) {
        void navigate({ to: '/setup', replace: true })
        return
      }
      setData(result)
      setError(null)

      // Missed days are forfeited on-chain in the background, once per visit, so the page never
      // waits on a transaction. The dashboard refreshes when the sweep lands.
      if ((result.escrow?.lapsedDays ?? 0) > 0 && !sweptRef.current) {
        sweptRef.current = true
        sweepLapsedDays()
          .then(({ forfeited }) => {
            if (forfeited > 0) void getDashboard().then(setData)
          })
          .catch((cause: unknown) => {
            // Lapsed stakes stay locked in escrow until a later sweep; nothing to show the user.
            console.error('[dashboard] forfeit sweep failed:', cause)
          })
      }
    } catch (cause) {
      console.error('[dashboard] load failed:', cause)
      setError('Your dashboard could not be loaded. Refresh to try again.')
    }
  }, [navigate])

  useEffect(() => {
    void load()
  }, [load])

  if (error) {
    return (
      <p role="alert" className="field-error">
        {error}
      </p>
    )
  }
  if (!data) {
    return <p className="text-muted">Loading your challenge…</p>
  }
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Link to="/dashboard/sleep" className={buttonStyles({ variant: 'secondary', size: 'sm' })}>
          <Moon className="size-4" aria-hidden="true" /> Sleep & sick days
        </Link>
      </div>
      <DashboardViewComponent data={data} onRefresh={() => void load()} />
    </div>
  )
}
