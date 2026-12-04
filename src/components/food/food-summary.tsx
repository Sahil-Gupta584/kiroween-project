import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Flame, Trash2, Utensils } from 'lucide-react'
import { MEAL_TYPE_LABELS, mealTotals } from '#/lib/food/meal'
import type { FoodPageView } from '#/lib/server/food'
import { deleteMeal } from '#/lib/server/food'
import { connectGoogleHealth } from '#/lib/auth-client'
import { Button } from '#/components/ui/button'
import { Card } from '#/components/ui/card'
import { cn } from '#/lib/utils'

const kcal = (value: number) => `${value.toLocaleString('en-US')} kcal`

function weekdayOf(date: string): string {
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(
    new Date(`${date}T12:00:00Z`),
  )
}

function BurnedNotice({ view }: { view: FoodPageView }) {
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function reconnect() {
    setConnecting(true)
    setError(null)
    try {
      const { error: err } = await connectGoogleHealth('/dashboard/calories')
      if (err) {
        console.error('[food] Google Health reconnect failed:', err)
        setError(err.message ?? 'Google did not grant the activity permission. Try again.')
        setConnecting(false)
      }
    } catch (cause) {
      console.error('[food] Google Health reconnect failed:', cause)
      setError('Could not reach Google. Check your connection and try again.')
      setConnecting(false)
    }
  }

  if (view.burnedStatus === 'sample') {
    return (
      <p className="text-xs font-semibold text-amber-800">
        Calories burned are sample data. No wearable is connected.
      </p>
    )
  }
  if (view.burnedStatus === 'not-connected') {
    return (
      <p className="text-xs text-[#5a6678]">
        Calories burned come from your Fitbit or Pixel Watch.{' '}
        <Link to="/dashboard/sleep" className="font-bold text-[#2b66f2] underline">
          Connect Google Health
        </Link>{' '}
        to see them.
      </p>
    )
  }
  if (view.burnedStatus === 'needs-activity-permission') {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs text-[#5a6678]">
        <span>Calories burned need one more Google Health permission (activity).</span>
        <Button size="sm" variant="secondary" disabled={connecting} onClick={() => void reconnect()}>
          {connecting ? 'Opening Google…' : 'Allow activity access'}
        </Button>
        {error ? (
          <span role="alert" className="font-semibold text-rose-700">
            {error}
          </span>
        ) : null}
      </div>
    )
  }
  if (view.burnedStatus === 'error') {
    return (
      <p role="alert" className="text-xs font-semibold text-rose-700">
        {view.burnedError}
      </p>
    )
  }
  return <p className="text-xs text-[#5a6678]">Calories burned from Google Health.</p>
}

export function TodayCard({ view }: { view: FoodPageView }) {
  const today = view.days.find((day) => day.date === view.today)
  const eaten = today?.eatenKcal ?? 0
  const burned = today?.burnedKcal ?? null
  const macros = mealTotals(view.meals.flatMap((entry) => entry.items))
  const balance = burned === null ? null : eaten - burned
  const scale = Math.max(eaten, burned ?? 0, 1)

  return (
    <Card className="space-y-4 p-6">
      <p className="font-mono text-xs font-bold uppercase tracking-wider text-[#2b66f2]">Today</p>
      <div className="grid grid-cols-3 gap-3">
        <div>
          <p className="flex items-center gap-1 text-[0.68rem] font-bold uppercase tracking-wider text-[#5a6678]">
            <Utensils className="size-3.5" aria-hidden="true" /> Eaten
          </p>
          <p className="mt-1 font-mono text-2xl font-extrabold text-[#0d1b2a]">{kcal(eaten)}</p>
        </div>
        <div>
          <p className="flex items-center gap-1 text-[0.68rem] font-bold uppercase tracking-wider text-[#5a6678]">
            <Flame className="size-3.5" aria-hidden="true" /> Burned
          </p>
          <p className="mt-1 font-mono text-2xl font-extrabold text-[#0d1b2a]">
            {burned === null ? '–' : kcal(burned)}
          </p>
        </div>
        <div>
          <p className="text-[0.68rem] font-bold uppercase tracking-wider text-[#5a6678]">Balance</p>
          <p
            className={cn(
              'mt-1 font-mono text-2xl font-extrabold',
              balance === null ? 'text-[#0d1b2a]' : balance > 0 ? 'text-amber-700' : 'text-emerald-700',
            )}
          >
            {balance === null ? '–' : `${balance > 0 ? '+' : '−'}${Math.abs(balance).toLocaleString('en-US')}`}
          </p>
        </div>
      </div>
      <div className="space-y-1.5" aria-hidden="true">
        <div className="h-2.5 overflow-hidden rounded-full bg-[#0d1b2a0d]">
          <div className="h-full rounded-full bg-[#2b66f2]" style={{ width: `${(eaten / scale) * 100}%` }} />
        </div>
        {burned !== null ? (
          <div className="h-2.5 overflow-hidden rounded-full bg-[#0d1b2a0d]">
            <div
              className="h-full rounded-full bg-amber-400"
              style={{ width: `${(burned / scale) * 100}%` }}
            />
          </div>
        ) : null}
      </div>
      <p className="font-mono text-xs text-[#5a6678]">
        Protein {macros.proteinG} g · Carbs {macros.carbsG} g · Fat {macros.fatG} g
      </p>
      <BurnedNotice view={view} />
    </Card>
  )
}

export function MealsList({ view, onChanged }: { view: FoodPageView; onChanged: () => void }) {
  const [deleting, setDeleting] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function remove(mealId: string) {
    setDeleting(mealId)
    setError(null)
    try {
      await deleteMeal({ data: { mealId } })
      onChanged()
    } catch (cause) {
      console.error('[food] deleting the meal failed:', cause)
      setError(`The meal was not deleted: ${(cause as Error).message}`)
    } finally {
      setDeleting(null)
    }
  }

  return (
    <Card className="space-y-3 p-6">
      <h2 className="font-display text-lg font-bold text-[#0d1b2a]">Today’s meals</h2>
      {view.meals.length === 0 ? (
        <p className="text-sm text-[#5a6678]">Nothing logged yet today.</p>
      ) : (
        <ul className="divide-y divide-[#0d1b2a0d]">
          {view.meals.map((entry) => (
            <li key={entry.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#0d1b2a]">
                  {MEAL_TYPE_LABELS[entry.mealType]}{' '}
                  <span className="font-normal text-[#5a6678]">
                    ·{' '}
                    {new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(
                      new Date(entry.eatenAt),
                    )}
                    {entry.source === 'manual' ? ' · typed' : ' · AI estimate'}
                  </span>
                </p>
                {entry.source !== 'manual' ? (
                  <p className="truncate text-xs text-[#5a6678]">
                    {entry.items.map((item) => item.name).join(', ')}
                  </p>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="font-mono text-sm font-bold text-[#0d1b2a]">
                  {kcal(mealTotals(entry.items).kcal)}
                </span>
                <button
                  type="button"
                  disabled={deleting === entry.id}
                  onClick={() => void remove(entry.id)}
                  aria-label={`Delete ${MEAL_TYPE_LABELS[entry.mealType].toLowerCase()}`}
                  className="rounded-lg p-1.5 text-[#5a6678] hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {error ? (
        <p role="alert" className="text-xs font-semibold text-rose-700">
          {error}
        </p>
      ) : null}
    </Card>
  )
}

export function WeekChart({ view }: { view: FoodPageView }) {
  const scale = Math.max(1, ...view.days.flatMap((day) => [day.eatenKcal, day.burnedKcal ?? 0]))
  return (
    <Card className="space-y-4 p-6">
      <h2 className="font-display text-lg font-bold text-[#0d1b2a]">Last 7 days</h2>
      <div className="relative h-40">
        <ul className="flex h-full items-end gap-2 sm:gap-3">
          {view.days.map((day) => (
            <li key={day.date} className="flex h-full flex-1 items-end justify-center gap-0.5">
              <span
                className="w-1/2 max-w-4 rounded-t bg-[#2b66f2]"
                style={{ height: `${(day.eatenKcal / scale) * 100}%` }}
              />
              <span
                className="w-1/2 max-w-4 rounded-t bg-amber-400"
                style={{ height: `${((day.burnedKcal ?? 0) / scale) * 100}%` }}
              />
              <span className="sr-only">
                {weekdayOf(day.date)}: eaten {day.eatenKcal} kcal
                {day.burnedKcal !== null ? `, burned ${day.burnedKcal} kcal` : ''}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <ul className="flex gap-2 sm:gap-3" aria-hidden="true">
        {view.days.map((day) => (
          <li key={day.date} className="flex-1 text-center text-[0.7rem] font-semibold text-[#5a6678]">
            {weekdayOf(day.date)}
          </li>
        ))}
      </ul>
      <p className="flex gap-4 text-xs text-[#5a6678]">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-[#2b66f2]" aria-hidden="true" /> Eaten
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-amber-400" aria-hidden="true" /> Burned
        </span>
      </p>
    </Card>
  )
}
