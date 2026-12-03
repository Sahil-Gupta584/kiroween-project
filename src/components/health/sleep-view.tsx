import { useState } from 'react'
import { Activity, HeartPulse, Loader2, Moon, Thermometer } from 'lucide-react'
import type { IllnessAssessment } from '#/lib/health/illness'
import type { SleepNight } from '#/lib/health/types'
import type { SleepPageView } from '#/lib/server/health'
import { checkHealthNow } from '#/lib/server/health'
import { connectGoogleHealth } from '#/lib/auth-client'
import { formatDate } from '#/lib/format'
import { Button } from '#/components/ui/button'
import { Card } from '#/components/ui/card'

function hoursAndMinutes(minutes: number): string {
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
}

export function ConnectGoogleHealthCard() {
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function connect() {
    setConnecting(true)
    setError(null)
    try {
      const { error: err } = await connectGoogleHealth()
      if (err) {
        console.error('[sleep] Google Health connect failed:', err)
        setError(err.message ?? 'Google did not grant the health permissions. Try again.')
        setConnecting(false)
      }
      // On success the browser is on its way to Google's consent screen.
    } catch (cause) {
      console.error('[sleep] Google Health connect failed:', cause)
      setError('Could not reach Google. Check your connection and try again.')
      setConnecting(false)
    }
  }

  return (
    <Card className="space-y-3 p-6">
      <h2 className="font-display text-lg font-bold text-[#0d1b2a]">Connect Google Health</h2>
      <p className="text-sm text-[#5a6678]">
        Read sleep, resting heart rate and skin temperature from your Fitbit or Pixel Watch. If
        your vitals show you&apos;re sick, that day&apos;s workout becomes optional and you keep
        its stake. StakeFit only reads; it never writes to your health data.
      </p>
      <Button variant="primary" disabled={connecting} aria-busy={connecting} onClick={() => void connect()}>
        {connecting ? (
          <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" />
        ) : (
          <HeartPulse className="size-4" aria-hidden="true" />
        )}
        {connecting ? 'Opening Google…' : 'Connect Google Health'}
      </Button>
      {error ? (
        <p role="alert" className="text-xs font-semibold text-rose-700">
          {error}
        </p>
      ) : null}
    </Card>
  )
}

export function SampleDataBadge() {
  return (
    <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
      Sample data. No wearable is connected, so these nights and vitals are generated for the
      demo, with Day 1 of your challenge as a sick day. Connect Google Health to use real data.
    </p>
  )
}

export function CheckNowButton({ onChecked }: { onChecked: () => void }) {
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function run() {
    setBusy(true)
    setError(null)
    setStatus(null)
    try {
      const { excused, checked } = await checkHealthNow()
      setStatus(
        excused.length > 0
          ? `Sick day recorded for day ${excused.join(', ')}. Its stake is now claimable.`
          : checked > 0
            ? 'Checked. No sick days found.'
            : 'Nothing to check: every day so far is already settled or checked.',
      )
      onChecked()
    } catch (cause) {
      console.error('[sleep] check now failed:', cause)
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2">
      <Button variant="secondary" disabled={busy} aria-busy={busy} onClick={() => void run()}>
        {busy ? <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" /> : null}
        {busy ? 'Checking…' : 'Check for a sick day now'}
      </Button>
      <p role="status" aria-live="polite" className="text-xs font-semibold text-emerald-700">
        {status}
      </p>
      {error ? (
        <p role="alert" className="text-xs font-semibold text-rose-700">
          {error}
        </p>
      ) : null}
    </div>
  )
}

const STAGE_COLORS: Record<string, string> = {
  DEEP: 'bg-[#1e3a8a]',
  REM: 'bg-[#2b66f2]',
  LIGHT: 'bg-[#93b4f8]',
  AWAKE: 'bg-amber-300',
}

function NightRow({ night }: { night: SleepNight }) {
  const total = Object.values(night.stages).reduce((sum, minutes) => sum + minutes, 0) || 1
  return (
    <li className="space-y-1.5">
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-semibold text-[#0d1b2a]">{formatDate(night.endTime)}</span>
        <span className="font-mono font-bold text-[#0d1b2a]">
          {hoursAndMinutes(night.minutesAsleep)} asleep
        </span>
      </div>
      <div
        className="flex h-2.5 overflow-hidden rounded-full bg-[#0d1b2a0d]"
        role="img"
        aria-label={Object.entries(night.stages)
          .map(([stage, minutes]) => `${stage.toLowerCase()} ${minutes} minutes`)
          .join(', ')}
      >
        {['DEEP', 'REM', 'LIGHT', 'AWAKE'].map((stage) =>
          night.stages[stage] ? (
            <span
              key={stage}
              className={STAGE_COLORS[stage]}
              style={{ width: `${(night.stages[stage] / total) * 100}%` }}
            />
          ) : null,
        )}
      </div>
    </li>
  )
}

export function SleepNights({ nights }: { nights: SleepNight[] }) {
  return (
    <Card className="space-y-4 p-6">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold text-[#0d1b2a]">
        <Moon className="size-5 text-[#2b66f2]" aria-hidden="true" /> Last nights
      </h2>
      {nights.length === 0 ? (
        <p className="text-sm text-[#5a6678]">No sleep recorded in the last 7 nights.</p>
      ) : (
        <ul className="space-y-4">
          {nights.map((night) => (
            <NightRow key={night.startTime} night={night} />
          ))}
        </ul>
      )}
      <p className="flex flex-wrap gap-3 text-[0.7rem] font-semibold text-[#5a6678]">
        {Object.entries(STAGE_COLORS).map(([stage, color]) => (
          <span key={stage} className="inline-flex items-center gap-1">
            <span className={`size-2 rounded-full ${color}`} aria-hidden="true" />
            {stage.toLowerCase()}
          </span>
        ))}
      </p>
    </Card>
  )
}

function VitalsRow({ day }: { day: IllnessAssessment }) {
  const delta =
    day.restingHeartRateBpm !== null && day.restingHeartRateBaselineBpm !== null
      ? day.restingHeartRateBpm - day.restingHeartRateBaselineBpm
      : null
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 border-b border-[#0d1b2a0d] py-2.5 last:border-0">
      <span className="w-20 text-sm font-semibold text-[#0d1b2a]">{formatDate(`${day.date}T12:00:00Z`)}</span>
      <span className="inline-flex items-center gap-1 font-mono text-xs text-[#5a6678]">
        <HeartPulse className="size-3.5" aria-hidden="true" />
        {day.restingHeartRateBpm ?? '–'} bpm
        {delta !== null ? ` (${delta >= 0 ? '+' : ''}${Math.round(delta)})` : ''}
      </span>
      <span className="inline-flex items-center gap-1 font-mono text-xs text-[#5a6678]">
        <Thermometer className="size-3.5" aria-hidden="true" />
        {day.skinTemperatureDeltaCelsius !== null
          ? `${day.skinTemperatureDeltaCelsius >= 0 ? '+' : ''}${day.skinTemperatureDeltaCelsius.toFixed(1)} °C`
          : '–'}
      </span>
      <span
        className={
          day.status === 'sick'
            ? 'rounded-full bg-rose-50 px-2 py-0.5 text-xs font-bold text-rose-700'
            : day.status === 'healthy'
              ? 'rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-700'
              : 'rounded-full bg-[#0d1b2a0d] px-2 py-0.5 text-xs font-bold text-[#5a6678]'
        }
      >
        {day.status === 'sick' ? '🤒 Sick' : day.status === 'healthy' ? 'Normal' : 'No data'}
      </span>
    </li>
  )
}

export function VitalsList({ days }: { days: SleepPageView['days'] }) {
  return (
    <Card className="space-y-3 p-6">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold text-[#0d1b2a]">
        <Activity className="size-5 text-[#2b66f2]" aria-hidden="true" /> Sick-day check
      </h2>
      <p className="text-xs text-[#5a6678]">
        A day counts as sick when your resting heart rate is at least 5 bpm above your 14-day
        median <strong>and</strong> your skin temperature is at least 0.8 °C above baseline. The
        check runs once a day; sick days are excused on-chain and their stake becomes claimable.
      </p>
      <ul>
        {days.map((day) => (
          <VitalsRow key={day.date} day={day} />
        ))}
      </ul>
    </Card>
  )
}
