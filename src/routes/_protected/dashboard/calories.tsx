import { Link, createFileRoute } from '@tanstack/react-router'
import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { getFoodPage } from '#/lib/server/food'
import type { FoodPageView } from '#/lib/server/food'
import { MealLogger } from '#/components/food/meal-logger'
import { MealsList, TodayCard, WeekChart } from '#/components/food/food-summary'

export const Route = createFileRoute('/_protected/dashboard/calories')({
  component: CaloriesPage,
})

function CaloriesPage() {
  const [view, setView] = useState<FoodPageView | null>(null)
  const [error, setError] = useState<string | null>(null)

  // The browser's timezone decides which day "today" is.
  const load = useCallback(async () => {
    try {
      setView(
        await getFoodPage({ data: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } }),
      )
      setError(null)
    } catch (cause) {
      console.error('[food] page load failed:', cause)
      setError('Your food log could not be loaded. Refresh to try again.')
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
      <h1 className="font-display text-3xl font-extrabold tracking-tight text-[#0d1b2a]">Calories</h1>

      {error ? (
        <p role="alert" className="field-error">
          {error}
        </p>
      ) : !view ? (
        <p className="text-muted">Loading your calories…</p>
      ) : (
        <>
          <TodayCard view={view} />
          <MealLogger
            aiKeySource={view.aiKeySource}
            onSaved={() => void load()}
            onKeyChanged={() => void load()}
          />
          <MealsList view={view} onChanged={() => void load()} />
          <WeekChart view={view} />
        </>
      )}
    </div>
  )
}
