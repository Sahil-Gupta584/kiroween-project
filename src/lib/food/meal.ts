import { z } from 'zod'

// Shared by the AI estimate, the review form and the server functions.

export const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack'] as const
export type MealType = (typeof MEAL_TYPES)[number]

export const MEAL_TYPE_LABELS: Record<MealType, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
}

// A single portion over 5,000 kcal is a typo or a bad estimate, not a meal.
export const MAX_ITEM_KCAL = 5_000
export const MAX_ITEMS_PER_MEAL = 30
export const MAX_DESCRIPTION_LENGTH = 500
// The browser shrinks photos to ~1024 px JPEG (~150 KB); 4 MB leaves room for PNG uploads.
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024
export const IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export type ImageMimeType = (typeof IMAGE_MIME_TYPES)[number]

const grams = z.number().min(0).max(1_000).nullable()

export const mealItemSchema = z.object({
  name: z.string().trim().min(1, 'Name the food.').max(120),
  portion: z.string().trim().max(80).nullable(),
  kcal: z
    .number({ error: 'Enter calories.' })
    .min(0, 'Calories can’t be negative.')
    .max(MAX_ITEM_KCAL, `At most ${MAX_ITEM_KCAL} kcal per item.`),
  proteinG: grams,
  carbsG: grams,
  fatG: grams,
})

export type MealItem = z.infer<typeof mealItemSchema>

export const mealItemsSchema = z
  .array(mealItemSchema)
  .min(1, 'Add at least one item.')
  .max(MAX_ITEMS_PER_MEAL)

export type MealTotals = { kcal: number; proteinG: number; carbsG: number; fatG: number }

export function mealTotals(items: MealItem[]): MealTotals {
  const sum = (pick: (item: MealItem) => number | null) =>
    Math.round(items.reduce((total, item) => total + (pick(item) ?? 0), 0))
  return {
    kcal: sum((item) => item.kcal),
    proteinG: sum((item) => item.proteinG),
    carbsG: sum((item) => item.carbsG),
    fatG: sum((item) => item.fatG),
  }
}

// Size of the bytes a base64 string decodes to, without decoding it.
export function base64ByteLength(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
  return Math.floor((base64.length * 3) / 4) - padding
}

export const imageInputSchema = z.object({
  mimeType: z.enum(IMAGE_MIME_TYPES),
  base64: z
    .string()
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'The image is not valid base64.')
    .refine((value) => base64ByteLength(value) <= MAX_IMAGE_BYTES, 'The photo is larger than 4 MB.'),
})

// What the AI returns. Numbers are rounded and clamped before the user sees them.
export const aiEstimateSchema = z.object({
  is_food: z.boolean(),
  items: z
    .array(
      z.object({
        name: z.string(),
        portion: z.string().nullable().optional(),
        kcal: z.number(),
        protein_g: z.number().nullable().optional(),
        carbs_g: z.number().nullable().optional(),
        fat_g: z.number().nullable().optional(),
      }),
    )
    .max(MAX_ITEMS_PER_MEAL),
})

function clamp(value: number | null | undefined, max: number): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null
  return Math.round(Math.min(max, Math.max(0, value)))
}

export function itemsFromAiEstimate(estimate: z.infer<typeof aiEstimateSchema>): MealItem[] {
  return estimate.items
    .filter((item) => item.name.trim().length > 0)
    .map((item) => ({
      name: item.name.trim().slice(0, 120),
      portion: item.portion?.trim().slice(0, 80) || null,
      kcal: clamp(item.kcal, MAX_ITEM_KCAL) ?? 0,
      proteinG: clamp(item.protein_g, 1_000),
      carbsG: clamp(item.carbs_g, 1_000),
      fatG: clamp(item.fat_g, 1_000),
    }))
}
