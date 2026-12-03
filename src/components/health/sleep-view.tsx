import { useState } from 'react'
import { BedDouble, HeartPulse, Loader2, Moon, Sunrise, Thermometer, Timer } from 'lucide-react'
import type { IllnessAssessment } from '#/lib/health/illness'
import type { SleepNight } from '#/lib/health/types'
import {
  SLEEP_GOAL_MINUTES,
  SLEEP_MIN_HEALTHY_MINUTES,
  averageSleep,
  formatClock,
  formatDuration,
  sleepEfficiency,
} from '#/lib/health/sleep-stats'
import type { SleepPageView } from '#/lib/server/health'
import { checkHealthNow } from '#/lib/server/health'
import { connectGoogleHealth } from '#/lib/auth-client'
import { formatDate } from '#/lib/format'
import { Button } from '#/components/ui/button'
import { Card } from '#/components/ui/card'
import { cn } from '#/lib/utils'

const STAGES = [
  { key: 'DEEP', label: 'Deep', color: 'bg-[#1e3a8a]' },
  { key: 'REM', label: 'REM', color: 'bg-[#2b66f2]' },
  { key: 'LIGHT', label: 'Light', color: 'bg-[#93b4f8]' },
  { key: 'AWAKE', label: 'Awake', color: 'bg-amber-300' },
] as const

function clockOf(iso: string): string {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(
    new Date(iso),
  )
}

function weekdayOf(iso: string): string {
  return new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(new Date(iso))
}

function percent(value: number | null): string {
  return value === null ? '–' : `${Math.round(value * 100)}%`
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
        See your sleep from your Fitbit or Pixel Watch: how long you slept, your sleep stages and
        how consistent your bedtime is. Your overnight vitals also tell us when you&apos;re sick, so
        that day&apos;s workout becomes optional. StakeFit only reads your data.
      </p>
      <Button
        variant="primary"
        disabled={connecting}
        aria-busy={connecting}
        onClick={() => void connect()}
      >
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
      Sample data. No wearable is connected, so these nights and vitals are generated for the demo.
      Connect Google Health to see your real sleep.
    </p>
  )
}

function StageBar({ night, className }: { night: SleepNight; className?: string }) {
  const total = STAGES.reduce((sum, stage) => sum + (night.stages[stage.key] ?? 0), 0) || 1
  return (
    <div
      className={cn('flex overflow-hidden rounded-full bg-[#0d1b2a0d]', className)}
      role="img"
      aria-label={STAGES.map(
        (stage) => `${stage.label} ${night.stages[stage.key] ?? 0} minutes`,
      ).join(', ')}
    >
      {STAGES.map((stage) =>
        night.stages[stage.key] ? (
          <span
            key={stage.key}
            className={stage.color}
            style={{ width: `${((night.stages[stage.key] ?? 0) / total) * 100}%` }}
          />
        ) : null,
      )}
    </div>
  )
}

function Metric({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode
  label: string
  value: string
}) {
  return (
    <div className="rounded-2xl border border-[#0d1b2a10] bg-[#faf8f5] p-3">
      <p className="flex items-center gap-1.5 text-[0.68rem] font-bold uppercase tracking-wider text-[#5a6678]">
        {icon}
        {label}
      </p>
      <p className="mt-1 font-mono text-lg font-extrabold text-[#0d1b2a]">{value}</p>
    </div>
  )
}

export function LastNightCard({ night }: { night: SleepNight | undefined }) {
  if (!night) {
    return (
      <Card className="p-6">
        <p className="text-sm text-[#5a6678]">
          No sleep recorded for last night yet. Your watch syncs when your phone is nearby.
        </p>
      </Card>
    )
  }
  const short = night.minutesAsleep < SLEEP_MIN_HEALTHY_MINUTES
  return (
    <Card className="space-y-5 p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-xs font-bold uppercase tracking-wider text-[#2b66f2]">
            Last night · {formatDate(night.endTime)}
          </p>
          <p className="mt-1 font-display text-4xl font-extrabold tracking-tight text-[#0d1b2a]">
            {formatDuration(night.minutesAsleep)}
          </p>
          <p className={cn('text-sm font-semibold', short ? 'text-amber-700' : 'text-emerald-700')}>
            {short
              ? `${formatDuration(SLEEP_MIN_HEALTHY_MINUTES - night.minutesAsleep)} short of 7 hours`
              : 'Within the recommended 7–9 hours'}
          </p>
        </div>
        <Moon className="size-10 text-[#2b66f2]/30" aria-hidden="true" />
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Metric
          icon={<BedDouble className="size-3.5" aria-hidden="true" />}
          label="Bedtime"
          value={clockOf(night.startTime)}
        />
        <Metric
          icon={<Sunrise className="size-3.5" aria-hidden="true" />}
          label="Woke up"
          value={clockOf(night.endTime)}
        />
        <Metric
          icon={<Moon className="size-3.5" aria-hidden="true" />}
          label="Efficiency"
          value={percent(sleepEfficiency(night))}
        />
        <Metric
          icon={<Timer className="size-3.5" aria-hidden="true" />}
          label="Fell asleep in"
          value={`${night.minutesToFallAsleep} min`}
        />
      </div>

      <div className="space-y-2">
        <StageBar night={night} className="h-3" />
        <ul className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
          {STAGES.map((stage) => (
            <li key={stage.key} className="flex items-center gap-1.5 text-[#5a6678]">
              <span className={`size-2.5 rounded-full ${stage.color}`} aria-hidden="true" />
              <span className="font-semibold text-[#0d1b2a]">{stage.label}</span>
              {formatDuration(night.stages[stage.key] ?? 0)}
            </li>
          ))}
        </ul>
      </div>
    </Card>
  )
}

// Oldest night on the left. The dashed line is the 8-hour goal.
export function SleepWeekChart({ nights }: { nights: SleepNight[] }) {
  const ordered = [...nights].sort((a, b) => (a.endTime < b.endTime ? -1 : 1))
  const scale = Math.max(SLEEP_GOAL_MINUTES + 60, ...ordered.map((n) => n.minutesInSleepPeriod))
  return (
    <Card className="space-y-4 p-6">
      <h2 className="font-display text-lg font-bold text-[#0d1b2a]">Last {ordered.length} nights</h2>
      {ordered.length === 0 ? (
        <p className="text-sm text-[#5a6678]">No sleep recorded this week.</p>
      ) : (
        <div>
          <div className="relative mt-5 h-40">
            <div
              className="absolute inset-x-0 border-t border-dashed border-emerald-500/70"
              style={{ bottom: `${(SLEEP_GOAL_MINUTES / scale) * 100}%` }}
              aria-hidden="true"
            />
            <ul className="flex h-full items-end gap-2 sm:gap-3">
              {ordered.map((night) => (
                <li key={night.startTime} className="flex h-full flex-1 items-end justify-center">
                  <div
                    className={cn(
                      'relative w-full max-w-10 rounded-t-lg',
                      night.minutesAsleep >= SLEEP_MIN_HEALTHY_MINUTES
                        ? 'bg-[#2b66f2]'
                        : 'bg-amber-400',
                    )}
                    style={{ height: `${(night.minutesAsleep / scale) * 100}%` }}
                  >
                    <span className="absolute -top-4 left-1/2 -translate-x-1/2 font-mono text-[0.65rem] font-bold text-[#0d1b2a]">
                      {(night.minutesAsleep / 60).toFixed(1)}h
                    </span>
                    <span className="sr-only">
                      {weekdayOf(night.endTime)}: {formatDuration(night.minutesAsleep)} asleep
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
          <ul className="mt-1.5 flex gap-2 sm:gap-3" aria-hidden="true">
            {ordered.map((night) => (
              <li
                key={night.startTime}
                className="flex-1 text-center text-[0.7rem] font-semibold text-[#5a6678]"
              >
                {weekdayOf(night.endTime)}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs text-[#5a6678]">
        Dashed line: 8-hour goal. Amber bars are nights under 7 hours.
      </p>
    </Card>
  )
}

export function SleepAveragesCard({ nights }: { nights: SleepNight[] }) {
  const averages = averageSleep(nights)
  if (!averages) return null
  const consistent = averages.bedtimeSpreadMinutes <= 30
  return (
    <Card className="space-y-3 p-6">
      <h2 className="font-display text-lg font-bold text-[#0d1b2a]">Weekly averages</h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Metric
          icon={<Moon className="size-3.5" aria-hidden="true" />}
          label="Asleep"
          value={formatDuration(averages.minutesAsleep)}
        />
        <Metric
          icon={<BedDouble className="size-3.5" aria-hidden="true" />}
          label="Bedtime"
          value={formatClock(averages.bedtime)}
        />
        <Metric
          icon={<Sunrise className="size-3.5" aria-hidden="true" />}
          label="Wake time"
          value={formatClock(averages.wakeTime)}
        />
        <Metric
          icon={<Timer className="size-3.5" aria-hidden="true" />}
          label="Efficiency"
          value={percent(averages.efficiency)}
        />
      </div>
      <p className="text-sm text-[#5a6678]">
        {averages.nightsMeetingGoal} of {averages.nights} nights had at least 7 hours.{' '}
        {consistent
          ? `Your bedtime is consistent (within ${averages.bedtimeSpreadMinutes} min on average).`
          : `Your bedtime varies by about ${averages.bedtimeSpreadMinutes} min. A steadier bedtime usually means better sleep.`}
      </p>
    </Card>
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
    <div className="space-y-1.5">
      <Button
        variant="secondary"
        size="sm"
        disabled={busy}
        aria-busy={busy}
        onClick={() => void run()}
      >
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

function VitalsRow({ day }: { day: IllnessAssessment }) {
  const delta =
    day.restingHeartRateBpm !== null && day.restingHeartRateBaselineBpm !== null
      ? day.restingHeartRateBpm - day.restingHeartRateBaselineBpm
      : null
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 border-b border-[#0d1b2a0d] py-2 last:border-0">
      <span className="w-16 text-xs font-semibold text-[#0d1b2a]">
        {formatDate(`${day.date}T12:00:00Z`)}
      </span>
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
            ? 'rounded-full bg-violet-50 px-2 py-0.5 text-xs font-bold text-violet-700'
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

// Secondary: overnight vitals and the sick-day rule that makes a workout optional.
export function RecoveryCard({
  days,
  onChecked,
}: {
  days: SleepPageView['days']
  onChecked: () => void
}) {
  return (
    <Card className="space-y-3 p-6">
      <h2 className="font-display text-base font-bold text-[#0d1b2a]">Overnight vitals & sick days</h2>
      <p className="text-xs text-[#5a6678]">
        If your resting heart rate is at least 5 bpm above your 14-day median <strong>and</strong>{' '}
        your skin temperature is at least 0.8 °C above baseline, that day counts as a sick day: the
        workout becomes optional and you keep its stake. This is a screening rule for workouts, not
        a medical diagnosis.
      </p>
      <ul>
        {days.map((day) => (
          <VitalsRow key={day.date} day={day} />
        ))}
      </ul>
      <CheckNowButton onChecked={onChecked} />
    </Card>
  )
}
