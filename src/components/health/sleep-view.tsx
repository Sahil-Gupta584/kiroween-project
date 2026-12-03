import { useState } from 'react'
import {
  Activity,
  BedDouble,
  Droplets,
  HeartPulse,
  Loader2,
  Moon,
  Sunrise,
  Thermometer,
  Timer,
  Wind,
} from 'lucide-react'
import type { DailyVitals } from '#/lib/health/illness'
import type { SleepNight } from '#/lib/health/types'
import { readingOf, recoveryOf } from '#/lib/health/recovery'
import type { Recovery, VitalKey } from '#/lib/health/recovery'
import {
  SLEEP_GOAL_MINUTES,
  SLEEP_MIN_HEALTHY_MINUTES,
  averageSleep,
  formatClock,
  formatDuration,
  sleepDebtMinutes,
  sleepEfficiency,
  stageShare,
} from '#/lib/health/sleep-stats'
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
      Sample data. No wearable is connected, so these nights are generated for the demo. Connect
      Google Health to see your real sleep.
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

const RECOVERY_COPY: Record<Recovery, { label: string; tone: string; advice: string }> = {
  good: {
    label: 'Good recovery',
    tone: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    advice: 'Your HRV and resting heart rate are at or better than your baseline.',
  },
  fair: {
    label: 'Fair recovery',
    tone: 'bg-amber-50 text-amber-900 border-amber-200',
    advice: 'Slightly off your baseline. A normal workout is fine; skip the extra sets.',
  },
  low: {
    label: 'Low recovery',
    tone: 'bg-rose-50 text-rose-800 border-rose-200',
    advice: 'HRV is down or resting heart rate is up. Keep today’s workout easy.',
  },
  unknown: {
    label: 'Recovery unknown',
    tone: 'bg-[#0d1b2a08] text-[#5a6678] border-[#0d1b2a14]',
    advice: 'Not enough overnight HRV and heart rate history yet.',
  },
}

const VITALS: Array<{
  key: VitalKey
  label: string
  unit: string
  digits: number
  // Which direction is better, for the arrow colour. null: closer to baseline is better.
  better: 'up' | 'down' | null
  icon: React.ReactNode
}> = [
  {
    key: 'restingHeartRateBpm',
    label: 'Resting heart rate',
    unit: 'bpm',
    digits: 0,
    better: 'down',
    icon: <HeartPulse className="size-3.5" aria-hidden="true" />,
  },
  {
    key: 'hrvMilliseconds',
    label: 'Heart rate variability',
    unit: 'ms',
    digits: 0,
    better: 'up',
    icon: <Activity className="size-3.5" aria-hidden="true" />,
  },
  {
    key: 'spo2Percent',
    label: 'Blood oxygen',
    unit: '%',
    digits: 1,
    better: 'up',
    icon: <Droplets className="size-3.5" aria-hidden="true" />,
  },
  {
    key: 'breathsPerMinute',
    label: 'Breathing rate',
    unit: '/min',
    digits: 1,
    better: null,
    icon: <Wind className="size-3.5" aria-hidden="true" />,
  },
]

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

function VitalTile({
  vital,
  vitals,
  today,
}: {
  vital: (typeof VITALS)[number]
  vitals: DailyVitals[]
  today: string
}) {
  const reading = readingOf(vitals, today, vital.key)
  const week = Array.from({ length: 7 }, (_, index) => {
    const date = addDays(today, index - 6)
    return { date, value: readingOf(vitals, date, vital.key).value }
  })
  const values = week.map((d) => d.value).filter((v): v is number => v !== null)
  const low = Math.min(...values)
  const high = Math.max(...values)
  const delta =
    reading.value !== null && reading.baseline !== null ? reading.value - reading.baseline : null
  const good =
    delta === null || vital.better === null || Math.abs(delta) < 10 ** -vital.digits
      ? null
      : (vital.better === 'up') === delta > 0
  return (
    <div className="rounded-2xl border border-[#0d1b2a10] bg-[#faf8f5] p-3">
      <p className="flex items-center gap-1.5 text-[0.68rem] font-bold uppercase tracking-wider text-[#5a6678]">
        {vital.icon}
        {vital.label}
      </p>
      <p className="mt-1 font-mono text-lg font-extrabold text-[#0d1b2a]">
        {reading.value !== null ? `${reading.value.toFixed(vital.digits)} ${vital.unit}` : '–'}
      </p>
      <p
        className={cn(
          'text-xs font-semibold',
          good === null ? 'text-[#5a6678]' : good ? 'text-emerald-700' : 'text-amber-700',
        )}
      >
        {delta !== null && reading.baseline !== null
          ? `${delta >= 0 ? '+' : ''}${delta.toFixed(vital.digits)} vs your ${reading.baseline.toFixed(vital.digits)} baseline`
          : 'Baseline builds after 5 nights'}
      </p>
      {values.length > 1 ? (
        <div className="mt-2 flex h-8 items-end gap-1" aria-hidden="true">
          {week.map((day) => (
            <span
              key={day.date}
              className={cn(
                'flex-1 rounded-sm',
                day.date === today ? 'bg-[#2b66f2]' : 'bg-[#2b66f2]/30',
              )}
              style={{
                height:
                  day.value === null
                    ? '2px'
                    : `${high === low ? 60 : 20 + ((day.value - low) / (high - low)) * 80}%`,
              }}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}

export function OvernightVitalsCard({ vitals, today }: { vitals: DailyVitals[]; today: string }) {
  const recovery = RECOVERY_COPY[recoveryOf(vitals, today)]
  const skin = vitals.find((entry) => entry.date === today)?.skinTemperatureDeltaCelsius ?? null
  return (
    <Card className="space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg font-bold text-[#0d1b2a]">Overnight vitals</h2>
        <span className={cn('rounded-full border px-3 py-1 text-xs font-bold', recovery.tone)}>
          {recovery.label}
        </span>
      </div>
      <p className="text-sm text-[#5a6678]">{recovery.advice}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {VITALS.map((vital) => (
          <VitalTile key={vital.key} vital={vital} vitals={vitals} today={today} />
        ))}
      </div>
      <p className="flex items-center gap-1.5 text-xs text-[#5a6678]">
        <Thermometer className="size-3.5" aria-hidden="true" />
        Skin temperature:{' '}
        <span className="font-mono font-bold text-[#0d1b2a]">
          {skin !== null ? `${skin >= 0 ? '+' : ''}${skin.toFixed(1)} °C` : '–'}
        </span>{' '}
        vs your baseline. Baselines are your own 14-night medians, not population norms.
      </p>
    </Card>
  )
}

export function StageTrendCard({ nights }: { nights: SleepNight[] }) {
  const ordered = [...nights].sort((a, b) => (a.endTime < b.endTime ? -1 : 1))
  const withStages = ordered.filter((night) => stageShare(night, 'DEEP') !== null)
  if (withStages.length === 0) return null
  const average = (stage: 'DEEP' | 'REM') =>
    withStages.reduce((sum, night) => sum + (stageShare(night, stage) ?? 0), 0) / withStages.length
  return (
    <Card className="space-y-4 p-6">
      <h2 className="font-display text-lg font-bold text-[#0d1b2a]">Deep and REM sleep</h2>
      <ul className="space-y-2.5">
        {withStages.map((night) => {
          const deep = stageShare(night, 'DEEP') ?? 0
          const rem = stageShare(night, 'REM') ?? 0
          return (
            <li key={night.startTime} className="flex items-center gap-3">
              <span className="w-9 text-xs font-semibold text-[#5a6678]">{weekdayOf(night.endTime)}</span>
              <div
                className="flex h-3 flex-1 overflow-hidden rounded-full bg-[#93b4f8]/40"
                role="img"
                aria-label={`Deep ${Math.round(deep * 100)}%, REM ${Math.round(rem * 100)}%`}
              >
                <span className="bg-[#1e3a8a]" style={{ width: `${deep * 100}%` }} />
                <span className="bg-[#2b66f2]" style={{ width: `${rem * 100}%` }} />
              </div>
              <span className="w-24 text-right font-mono text-xs text-[#0d1b2a]">
                {Math.round(deep * 100)}% · {Math.round(rem * 100)}%
              </span>
            </li>
          )
        })}
      </ul>
      <p className="text-xs text-[#5a6678]">
        Deep (dark) and REM (blue) as a share of time asleep. This week: deep{' '}
        {Math.round(average('DEEP') * 100)}%, REM {Math.round(average('REM') * 100)}%. Adults
        typically spend about 13–23% in deep sleep and 20–25% in REM.
      </p>
    </Card>
  )
}

export function SleepAveragesCard({ nights }: { nights: SleepNight[] }) {
  const averages = averageSleep(nights)
  if (!averages) return null
  const consistent = averages.bedtimeSpreadMinutes <= 30
  const debt = sleepDebtMinutes(nights)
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
        <span className={cn('font-bold', debt > 0 ? 'text-amber-700' : 'text-emerald-700')}>
          {debt > 0 ? `Sleep debt: ${formatDuration(debt)} this week.` : 'No sleep debt this week.'}
        </span>{' '}
        {averages.nightsMeetingGoal} of {averages.nights} nights had at least 7 hours.{' '}
        {consistent
          ? `Your bedtime is consistent (within ${averages.bedtimeSpreadMinutes} min on average).`
          : `Your bedtime varies by about ${averages.bedtimeSpreadMinutes} min. A steadier bedtime usually means better sleep.`}
      </p>
    </Card>
  )
}
