import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useState } from 'react'
import { getDashboard } from '#/lib/server/challenges'
import type { DashboardView } from '#/lib/server/challenges'
import { DashboardView as DashboardViewComponent } from '#/components/challenge/dashboard-view'

export const Route = createFileRoute('/_protected/dashboard')({
  component: DashboardPage,
})

function DashboardPage() {
  const navigate = useNavigate()
  const [data, setData] = useState<DashboardView | null>(null)
  const [error, setError] = useState<string | null>(null)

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
    } catch (cause) {
      console.error('[dashboard] load failed:', cause)
      setError((cause as Error).message)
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
  return <DashboardViewComponent data={data} onRefresh={() => void load()} />
}
