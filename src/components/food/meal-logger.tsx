import { zodResolver } from '@hookform/resolvers/zod'
import { Link } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import { useFieldArray, useForm } from 'react-hook-form'
import { z } from 'zod'
import { Camera, Hash, Loader2, PencilLine, Plus, Sparkles, Trash2 } from 'lucide-react'
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_ITEM_KCAL,
  MEAL_TYPES,
  MEAL_TYPE_LABELS,
  mealItemsSchema,
  mealTotals,
} from '#/lib/food/meal'
import type { ImageMimeType, MealItem, MealType } from '#/lib/food/meal'
import { estimateMeal, saveMeal } from '#/lib/server/food'
import { GeminiKeyCard } from '#/components/ai/gemini-key-card'
import { Button } from '#/components/ui/button'
import { Card } from '#/components/ui/card'
import { Input } from '#/components/ui/input'
import { Label } from '#/components/ui/label'
import { cn } from '#/lib/utils'

const reviewSchema = z.object({
  mealType: z.enum(MEAL_TYPES),
  items: mealItemsSchema,
})

type ReviewValues = z.infer<typeof reviewSchema>

type Tab = 'photo' | 'text' | 'manual'

const PHOTO_MAX_EDGE = 1024

function defaultMealType(now = new Date()): MealType {
  const hour = now.getHours()
  if (hour < 11) return 'breakfast'
  if (hour < 15) return 'lunch'
  if (hour < 18) return 'snack'
  return 'dinner'
}

function emptyItem(): MealItem {
  return { name: '', portion: null, kcal: Number.NaN, proteinG: null, carbsG: null, fatG: null }
}

// Shrinks the photo in the browser before upload: a phone photo is 3–10 MB, the AI needs
// ~1024 px, and the server rejects anything over 4 MB.
async function preparePhoto(file: File): Promise<{ base64: string; mimeType: ImageMimeType }> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch (cause) {
    console.error('[food] could not read the photo:', cause)
    throw new Error('This photo format can’t be read here. Use a JPEG or PNG.')
  }
  const scale = Math.min(1, PHOTO_MAX_EDGE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Your browser could not process the photo.')
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.82),
  )
  if (!blob) throw new Error('Your browser could not process the photo.')
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the photo.'))
    reader.readAsDataURL(blob)
  })
  return { base64: dataUrl.slice(dataUrl.indexOf(',') + 1), mimeType: 'image/jpeg' }
}

function TabButton({
  active,
  icon,
  label,
  onClick,
}: {
  active: boolean
  icon: React.ReactNode
  label: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        'inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-sm font-bold transition-colors',
        active
          ? 'bg-[#2b66f2] text-white shadow-xs'
          : 'bg-white text-[#0d1b2a] hover:bg-[#eef3fb] border border-[#0d1b2a14]',
      )}
    >
      {icon}
      {label}
    </button>
  )
}

// Reviews an AI estimate (photo or text) before it is saved.
function ReviewForm({
  source,
  initialItems,
  onCancel,
  onSaved,
}: {
  source: 'photo' | 'text'
  initialItems: MealItem[]
  onCancel: () => void
  onSaved: () => void
}) {
  const [saveError, setSaveError] = useState<string | null>(null)
  const {
    register,
    control,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<ReviewValues>({
    resolver: zodResolver(reviewSchema),
    defaultValues: { mealType: defaultMealType(), items: initialItems },
  })
  const { fields, append, remove } = useFieldArray({ control, name: 'items' })
  const items = watch('items')
  const mealType = watch('mealType')
  const total = mealTotals(
    items.map((item) => ({ ...item, kcal: Number.isFinite(item.kcal) ? item.kcal : 0 })),
  )

  async function onSubmit(values: ReviewValues) {
    setSaveError(null)
    try {
      await saveMeal({
        data: {
          mealType: values.mealType,
          source,
          items: values.items.map((item) => ({ ...item, portion: item.portion || null })),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      })
      onSaved()
    } catch (cause) {
      console.error('[food] saving the meal failed:', cause)
      setSaveError(`The meal was not saved: ${(cause as Error).message}`)
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
      <MealTypePicker value={mealType} onChange={(next) => setValue('mealType', next)} />

      <ul className="space-y-2.5">
        {fields.map((field, index) => {
          // Can lag one render behind `fields` right after a remove.
          const item = items[index] as MealItem | undefined
          const macros =
            item?.proteinG !== null && item?.proteinG !== undefined
              ? `P ${item.proteinG} g · C ${item.carbsG ?? 0} g · F ${item.fatG ?? 0} g`
              : null
          const itemErrors = errors.items?.[index]
          return (
            <li key={field.id} className="rounded-2xl border border-[#0d1b2a10] bg-[#faf8f5] p-3">
              <div className="grid grid-cols-[1fr_6rem_auto] items-end gap-2 sm:grid-cols-[1fr_9rem_6rem_auto]">
                <div className="space-y-1">
                  <Label htmlFor={`item-name-${index}`} className="text-[0.68rem]">
                    Food
                  </Label>
                  <Input
                    id={`item-name-${index}`}
                    placeholder="e.g. Roti"
                    {...register(`items.${index}.name`)}
                  />
                </div>
                <div className="hidden space-y-1 sm:block">
                  <Label htmlFor={`item-portion-${index}`} className="text-[0.68rem]">
                    Portion
                  </Label>
                  <Input
                    id={`item-portion-${index}`}
                    placeholder="2 pieces"
                    {...register(`items.${index}.portion`)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`item-kcal-${index}`} className="text-[0.68rem]">
                    kcal
                  </Label>
                  <Input
                    id={`item-kcal-${index}`}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    className="font-mono"
                    {...register(`items.${index}.kcal`, { valueAsNumber: true })}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => remove(index)}
                  disabled={fields.length === 1}
                  aria-label={`Remove ${item?.name || 'item'}`}
                  className="mb-1 rounded-lg p-2 text-[#5a6678] hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30"
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </button>
              </div>
              {macros ? <p className="mt-1.5 font-mono text-[0.7rem] text-[#5a6678]">{macros}</p> : null}
              {itemErrors?.name || itemErrors?.kcal ? (
                <p role="alert" className="mt-1 text-xs font-semibold text-rose-600">
                  {itemErrors.name?.message ?? itemErrors.kcal?.message}
                </p>
              ) : null}
            </li>
          )
        })}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => append(emptyItem())}>
          <Plus className="size-4" aria-hidden="true" /> Add item
        </Button>
        <p className="font-mono text-sm font-extrabold text-[#0d1b2a]">Total {total.kcal} kcal</p>
      </div>
      <p className="text-xs text-[#5a6678]">AI estimate. Fix anything that looks off before saving.</p>
      {errors.items?.message ? (
        <p role="alert" className="text-xs font-semibold text-rose-600">
          {errors.items.message}
        </p>
      ) : null}
      {saveError ? (
        <p role="alert" className="text-xs font-semibold text-rose-600">
          {saveError}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={isSubmitting} aria-busy={isSubmitting}>
          {isSubmitting ? 'Saving…' : `Save ${MEAL_TYPE_LABELS[mealType].toLowerCase()}`}
        </Button>
      </div>
    </form>
  )
}

function MealTypePicker({ value, onChange }: { value: MealType; onChange: (next: MealType) => void }) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-[0.7rem] font-bold uppercase tracking-wider text-[#5a6678]">Meal</legend>
      <div className="flex flex-wrap gap-2">
        {MEAL_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            aria-pressed={value === type}
            onClick={() => onChange(type)}
            className={cn(
              'rounded-xl px-3 py-1.5 text-xs font-bold',
              value === type
                ? 'bg-[#0d1b2a] text-white'
                : 'border border-[#0d1b2a14] bg-white text-[#0d1b2a] hover:bg-[#eef3fb]',
            )}
          >
            {MEAL_TYPE_LABELS[type]}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

const caloriesSchema = z
  .number({ error: 'Enter calories.' })
  .int('Use a whole number.')
  .min(1, 'Enter calories.')
  .max(MAX_ITEM_KCAL, `At most ${MAX_ITEM_KCAL} kcal.`)

// Just a number: the meal is saved as one item named after the meal type.
function ManualCaloriesForm({ onSaved }: { onSaved: () => void }) {
  const [mealType, setMealType] = useState<MealType>(defaultMealType)
  const [calories, setCalories] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function save(event: React.FormEvent) {
    event.preventDefault()
    const parsed = caloriesSchema.safeParse(calories === '' ? Number.NaN : Number(calories))
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Enter calories.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      await saveMeal({
        data: {
          mealType,
          source: 'manual',
          items: [
            {
              name: MEAL_TYPE_LABELS[mealType],
              portion: null,
              kcal: parsed.data,
              proteinG: null,
              carbsG: null,
              fatG: null,
            },
          ],
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      })
      setCalories('')
      onSaved()
    } catch (cause) {
      console.error('[food] saving calories failed:', cause)
      setError(`The calories were not saved: ${(cause as Error).message}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={(event) => void save(event)} noValidate className="space-y-4">
      <MealTypePicker value={mealType} onChange={setMealType} />
      <div className="space-y-1.5">
        <Label htmlFor="manual-calories">Calories</Label>
        <div className="flex items-center gap-2">
          <Input
            id="manual-calories"
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_ITEM_KCAL}
            step={1}
            placeholder="e.g. 450"
            value={calories}
            onChange={(event) => setCalories(event.target.value)}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'manual-calories-error' : undefined}
            className="max-w-40 font-mono text-lg font-bold"
          />
          <span className="text-sm font-semibold text-[#5a6678]">kcal</span>
        </div>
      </div>
      {error ? (
        <p id="manual-calories-error" role="alert" className="text-xs font-semibold text-rose-600">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={saving} aria-busy={saving}>
          {saving ? 'Saving…' : `Save ${MEAL_TYPE_LABELS[mealType].toLowerCase()}`}
        </Button>
      </div>
    </form>
  )
}

type Review = { source: 'photo' | 'text'; items: MealItem[]; key: number }

export function MealLogger({
  aiKeySource,
  onSaved,
  onKeyChanged,
}: {
  aiKeySource: 'user' | 'server' | null
  onSaved: () => void
  onKeyChanged: () => void
}) {
  const aiAvailable = aiKeySource !== null
  const [tab, setTab] = useState<Tab>('text')
  const [description, setDescription] = useState('')
  const [photo, setPhoto] = useState<File | null>(null)
  const [estimating, setEstimating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // `key` remounts the review form so each estimate starts from fresh form state.
  const reviewKey = useRef(0)
  const [review, setReview] = useState<Review | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  function showReview(source: Review['source'], items: MealItem[]) {
    reviewKey.current += 1
    setReview({ source, items, key: reviewKey.current })
  }

  function reset() {
    setReview(null)
    setDescription('')
    setPhoto(null)
    setError(null)
    if (fileInput.current) fileInput.current.value = ''
  }

  function selectTab(next: Tab) {
    setTab(next)
    setError(null)
    setReview(null)
  }

  async function estimate() {
    setEstimating(true)
    setError(null)
    try {
      const note = description.trim()
      const result =
        tab === 'photo'
          ? await (async () => {
              if (!photo) throw new Error('Choose a photo first.')
              const prepared = await preparePhoto(photo)
              return estimateMeal({
                data: { kind: 'photo', ...prepared, ...(note ? { description: note } : {}) },
              })
            })()
          : await estimateMeal({ data: { kind: 'text', description: note } })
      showReview(tab === 'photo' ? 'photo' : 'text', result.items)
    } catch (cause) {
      console.error('[food] estimate failed:', cause)
      setError((cause as Error).message)
    } finally {
      setEstimating(false)
    }
  }

  return (
    <Card className="space-y-4 p-6">
      <h2 className="font-display text-lg font-bold text-[#0d1b2a]">Add a meal</h2>
      <div role="tablist" aria-label="How to add the meal" className="flex gap-2">
        <TabButton
          active={tab === 'photo'}
          icon={<Camera className="size-4" aria-hidden="true" />}
          label="Photo"
          onClick={() => selectTab('photo')}
        />
        <TabButton
          active={tab === 'text'}
          icon={<PencilLine className="size-4" aria-hidden="true" />}
          label="Describe"
          onClick={() => selectTab('text')}
        />
        <TabButton
          active={tab === 'manual'}
          icon={<Hash className="size-4" aria-hidden="true" />}
          label="Calories"
          onClick={() => selectTab('manual')}
        />
      </div>

      {tab === 'manual' ? (
        <ManualCaloriesForm onSaved={onSaved} />
      ) : !aiAvailable ? (
        <div className="space-y-3">
          <GeminiKeyCard compact onChange={onKeyChanged} />
          <p className="text-xs text-[#5a6678]">
            No key yet? Use the{' '}
            <button
              type="button"
              onClick={() => selectTab('manual')}
              className="font-bold text-[#2b66f2] underline"
            >
              Calories
            </button>{' '}
            tab to log a number now.
          </p>
        </div>
      ) : review ? (
        <ReviewForm
          key={review.key}
          source={review.source}
          initialItems={review.items}
          onCancel={reset}
          onSaved={() => {
            reset()
            onSaved()
          }}
        />
      ) : (
        <div className="space-y-3">
          {aiKeySource === 'server' ? (
            <p className="text-xs text-[#5a6678]">
              Using the app’s shared AI key (30 estimates a day).{' '}
              <Link to="/settings" className="font-bold text-[#2b66f2] underline">
                Add your own key
              </Link>{' '}
              for no limit.
            </p>
          ) : null}
          {tab === 'photo' ? (
            <div className="space-y-1.5">
              <Label htmlFor="meal-photo">Photo of your meal</Label>
              <input
                ref={fileInput}
                id="meal-photo"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(event) => setPhoto(event.target.files?.[0] ?? null)}
                className="block w-full text-sm text-[#5a6678] file:mr-3 file:rounded-xl file:border-0 file:bg-[#eef3fb] file:px-4 file:py-2 file:text-sm file:font-bold file:text-[#2b66f2]"
              />
              <p className="text-xs text-[#5a6678]">
                The photo is only sent for the estimate and is never stored.
              </p>
            </div>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="meal-description">
              {tab === 'photo' ? 'Anything the photo doesn’t show (optional)' : 'What did you eat?'}
            </Label>
            <textarea
              id="meal-description"
              rows={tab === 'photo' ? 2 : 3}
              maxLength={MAX_DESCRIPTION_LENGTH}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={
                tab === 'photo' ? 'e.g. cooked in ghee, 2 rotis' : 'e.g. 2 rotis, dal and a bowl of rice'
              }
              className="w-full rounded-xl border border-[#0d1b2a18] bg-white px-3 py-2 text-sm text-[#0d1b2a] focus:border-[#2b66f2] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2b66f2]/40"
            />
          </div>
          <div className="flex justify-end">
            <Button
              variant="primary"
              disabled={estimating || (tab === 'photo' ? !photo : description.trim().length < 2)}
              aria-busy={estimating}
              onClick={() => void estimate()}
            >
              {estimating ? (
                <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="size-4" aria-hidden="true" />
              )}
              {estimating ? 'Estimating…' : 'Estimate calories'}
            </Button>
          </div>
        </div>
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {estimating ? 'Estimating calories' : review ? 'Review the estimate before saving' : ''}
      </p>
      {error ? (
        <p role="alert" className="text-sm font-semibold text-rose-600">
          {error}
        </p>
      ) : null}
    </Card>
  )
}
