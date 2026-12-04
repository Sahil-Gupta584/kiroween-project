import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { isValidTimeZone } from '#/lib/challenge'
import { MAX_DESCRIPTION_LENGTH, MEAL_TYPES, imageInputSchema, mealItemsSchema } from '#/lib/food/meal'
import type { ImageMimeType, MealItem, MealType } from '#/lib/food/meal'
import * as server from './food.server'

export type FoodPageView = {
  today: string // yyyy-MM-dd in the user's timezone
  meals: Array<{
    id: string
    mealType: MealType
    source: 'photo' | 'text' | 'manual'
    items: MealItem[]
    eatenAt: string
  }>
  // Oldest first. burnedKcal is null when there's no data for that day.
  days: Array<{ date: string; eatenKcal: number; burnedKcal: number | null }>
  burnedStatus:
    | 'google_health'
    | 'sample'
    | 'not-connected'
    | 'needs-activity-permission'
    | 'error'
  burnedError: string | null
  // Which Gemini key meal estimates would use; null means Photo and Describe need a key first.
  aiKeySource: 'user' | 'server' | null
}

const timezoneSchema = z.string().min(1).max(64).refine(isValidTimeZone, 'Invalid timezone.')

export const getFoodPage = createServerFn({ method: 'GET' })
  .validator((data: { timezone: string }) => z.object({ timezone: timezoneSchema }).parse(data))
  .handler(async ({ data }) => server.getFoodPageImpl(data.timezone))

const description = z.string().trim().min(2, 'Describe the meal.').max(MAX_DESCRIPTION_LENGTH)

const estimateSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), description }),
  imageInputSchema.extend({
    kind: z.literal('photo'),
    description: z.string().trim().max(MAX_DESCRIPTION_LENGTH).optional(),
  }),
])

export const estimateMeal = createServerFn({ method: 'POST' })
  .validator(
    (
      data:
        | { kind: 'text'; description: string }
        | {
            kind: 'photo'
            base64: string
            mimeType: ImageMimeType
            description?: string
          },
    ) => estimateSchema.parse(data),
  )
  .handler(async ({ data }) => server.estimateMealImpl(data))

const saveMealSchema = z.object({
  mealType: z.enum(MEAL_TYPES),
  source: z.enum(['photo', 'text', 'manual']),
  items: mealItemsSchema,
  timezone: timezoneSchema,
})

export const saveMeal = createServerFn({ method: 'POST' })
  .validator((data: z.input<typeof saveMealSchema>) => saveMealSchema.parse(data))
  .handler(async ({ data }) => server.saveMealImpl(data))

export const deleteMeal = createServerFn({ method: 'POST' })
  .validator((data: { mealId: string }) => z.object({ mealId: z.string().uuid() }).parse(data))
  .handler(async ({ data }) => server.deleteMealImpl(data.mealId))
