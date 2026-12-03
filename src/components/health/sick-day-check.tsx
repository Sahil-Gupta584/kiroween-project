import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Loader2 } from 'lucide-react'
import { checkHealthNow } from '#/lib/server/health'
import { Button } from '#/components/ui/button'
import { Card } from '#/components/ui/card'

// Runs the same check as the daily cron, for this user, so a sick day shows up right away.
export function SickDayCheck({ onChecked }: { onChecked: () => void }) {
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notConnected, setNotConnected] = useState(false)

  async function run() {
    setBusy(true)
    setError(null)
    setStatus(null)
    setNotConnected(false)
    try {
      const { source, excused, checked } = await checkHealthNow()
      if (!source) {
        setNotConnected(true)
        return
      }
      setStatus(
        excused.length > 0
          ? `Sick day recorded for day ${excused.join(', ')}. The workout is optional and its stake is claimable.`
          : checked > 0
            ? 'Checked your vitals. No sick day found.'
            : 'Nothing to check: every day so far is already settled or checked.',
      )
      if (excused.length > 0) onChecked()
    } catch (cause) {
      console.error('[dashboard] sick-day check failed:', cause)
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="space-y-0.5">
        <p className="text-sm font-bold text-[#0d1b2a]">Sick-day check</p>
        <p className="text-xs text-[#5a6678]">
          Reads your overnight resting heart rate and skin temperature from Google Health. If both
          are elevated, the day&apos;s workout becomes optional and you keep its stake. It runs
          automatically once a day.
        </p>
        <p role="status" aria-live="polite" className="text-xs font-semibold text-emerald-700">
          {status}
        </p>
        {notConnected ? (
          <p className="text-xs font-semibold text-amber-800">
            Connect Google Health on the{' '}
            <Link to="/dashboard/sleep" className="underline">
              Sleep page
            </Link>{' '}
            first.
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-xs font-semibold text-rose-700">
            {error}
          </p>
        ) : null}
      </div>
      <Button
        variant="secondary"
        size="sm"
        className="shrink-0"
        disabled={busy}
        aria-busy={busy}
        onClick={() => void run()}
      >
        {busy ? <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" /> : null}
        {busy ? 'Checking…' : 'Check now'}
      </Button>
    </Card>
  )
}
