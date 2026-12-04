import { describe, expect, it } from 'vitest'
import {
  MAX_IMAGE_BYTES,
  aiEstimateSchema,
  base64ByteLength,
  imageInputSchema,
  itemsFromAiEstimate,
  mealItemsSchema,
  mealTotals,
} from './meal'

describe('meal totals', () => {
  it('sums calories and macros, treating unknown macros as zero', () => {
    expect(
      mealTotals([
        { name: 'Roti', portion: '2', kcal: 240, proteinG: 8, carbsG: 44, fatG: 4 },
        { name: 'Dal', portion: '1 bowl', kcal: 180, proteinG: 9, carbsG: 25, fatG: 5 },
        { name: 'Chai', portion: null, kcal: 90.4, proteinG: null, carbsG: null, fatG: null },
      ]),
    ).toEqual({ kcal: 510, proteinG: 17, carbsG: 69, fatG: 9 })
  })

  it('rejects an empty meal and impossible calories', () => {
    expect(mealItemsSchema.safeParse([]).success).toBe(false)
    expect(
      mealItemsSchema.safeParse([
        { name: 'Pizza', portion: null, kcal: 9_999, proteinG: null, carbsG: null, fatG: null },
      ]).success,
    ).toBe(false)
  })
})

describe('AI estimate', () => {
  it('rounds and clamps the model’s numbers and drops unnamed items', () => {
    const estimate = aiEstimateSchema.parse({
      is_food: true,
      items: [
        { name: ' Rice ', portion: '1 bowl', kcal: 205.6, protein_g: 4.3, carbs_g: 44.5, fat_g: -1 },
        { name: '', kcal: 100 },
        { name: 'Ghee', kcal: 99_999 },
      ],
    })
    expect(itemsFromAiEstimate(estimate)).toEqual([
      { name: 'Rice', portion: '1 bowl', kcal: 206, proteinG: 4, carbsG: 45, fatG: 0 },
      { name: 'Ghee', portion: null, kcal: 5_000, proteinG: null, carbsG: null, fatG: null },
    ])
  })
})

describe('image input', () => {
  it('measures decoded size from base64 length', () => {
    expect(base64ByteLength('TWFu')).toBe(3)
    expect(base64ByteLength('TWE=')).toBe(2)
    expect(base64ByteLength('TQ==')).toBe(1)
  })

  it('accepts small JPEGs and rejects other types and oversized photos', () => {
    expect(imageInputSchema.safeParse({ mimeType: 'image/jpeg', base64: 'TWFu' }).success).toBe(true)
    expect(imageInputSchema.safeParse({ mimeType: 'image/gif', base64: 'TWFu' }).success).toBe(false)
    const tooBig = 'A'.repeat(Math.ceil(((MAX_IMAGE_BYTES + 3) * 4) / 3))
    expect(imageInputSchema.safeParse({ mimeType: 'image/jpeg', base64: tooBig }).success).toBe(false)
  })
})
