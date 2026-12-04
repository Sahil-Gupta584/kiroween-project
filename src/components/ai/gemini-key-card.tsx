import { useEffect, useState } from 'react'
import { CheckCircle2, ExternalLink, KeyRound, Loader2, ShieldCheck } from 'lucide-react'
import { getAiKey, removeAiKey, saveAiKey, testAiKey } from '#/lib/server/ai-key'
import type { AiKeyView } from '#/lib/server/ai-key'
import { formatDateTime } from '#/lib/format'
import { Button } from '#/components/ui/button'
import { Card } from '#/components/ui/card'
import { Input } from '#/components/ui/input'
import { Label } from '#/components/ui/label'

const AI_STUDIO_KEYS_URL = 'https://aistudio.google.com/apikey'

function HowToGetKey() {
  return (
    <ol className="list-decimal space-y-1 pl-5 text-sm text-[#0d1b2a]">
      <li>
        Open{' '}
        <a
          href={AI_STUDIO_KEYS_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-0.5 font-bold text-[#2b66f2] underline"
        >
          Google AI Studio → API keys <ExternalLink className="size-3" aria-hidden="true" />
        </a>{' '}
        and sign in with your Google account.
      </li>
      <li>
        Click <strong>Create API key</strong> and copy it.
      </li>
      <li>Paste it below. We check it with Google before saving it.</li>
    </ol>
  )
}

// Add, check or remove the user's own Google AI Studio (Gemini) key. Used on Settings and inline
// on the Food page. `onChange` fires after the saved key changes, so the parent can reload.
export function GeminiKeyCard({
  compact = false,
  onChange,
}: {
  compact?: boolean
  onChange?: (view: AiKeyView) => void
}) {
  const [view, setView] = useState<AiKeyView | null>(null)
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState<'save' | 'test' | 'remove' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  useEffect(() => {
    getAiKey()
      .then(setView)
      .catch((cause: unknown) => {
        console.error('[ai-key] loading the key status failed:', cause)
        setError('Your AI key status could not be loaded. Refresh to try again.')
      })
  }, [])

  async function run(action: 'save' | 'test' | 'remove') {
    setBusy(action)
    setError(null)
    setStatus(null)
    try {
      const next =
        action === 'save'
          ? await saveAiKey({ data: { apiKey } })
          : action === 'test'
            ? await testAiKey()
            : await removeAiKey()
      setView(next)
      setApiKey('')
      setStatus(
        action === 'save'
          ? 'Key checked with Google and saved.'
          : action === 'test'
            ? 'Key works.'
            : 'Key removed.',
      )
      if (action !== 'test') onChange?.(next)
    } catch (cause) {
      console.error(`[ai-key] ${action} failed:`, cause)
      setError((cause as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const connected = view?.state === 'connected'
  const spinner = <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" />

  return (
    <Card className={compact ? 'space-y-3 border-dashed p-5' : 'space-y-4 p-6'}>
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#2b66f2]/10 text-[#2b66f2]">
          <KeyRound className="size-4" aria-hidden="true" />
        </span>
        <div className="space-y-0.5">
          <h2 className="font-display text-base font-bold text-[#0d1b2a]">
            {compact ? 'Connect your Google AI Studio key' : 'Google AI Studio key'}
          </h2>
          <p className="text-xs text-[#5a6678]">
            Photo and Describe use Gemini to estimate calories, on your own key and free quota.
          </p>
        </div>
      </div>

      {!view && !error ? <p className="text-sm text-[#5a6678]">Checking your key…</p> : null}

      {connected ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
          <div className="flex items-center gap-2 text-sm text-emerald-900">
            <CheckCircle2 className="size-4 text-emerald-600" aria-hidden="true" />
            <span>
              Connected <span className="font-mono font-bold">••••{view.last4}</span>
              {view.verifiedAt ? (
                <span className="text-emerald-800"> · checked {formatDateTime(view.verifiedAt)}</span>
              ) : null}
            </span>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => void run('test')}>
              {busy === 'test' ? spinner : null} Test key
            </Button>
            <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void run('remove')}>
              {busy === 'remove' ? spinner : null} Remove
            </Button>
          </div>
        </div>
      ) : null}

      {view && !connected ? (
        <>
          {view.state === 'unreadable' ? (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
              Your saved key (••••{view.last4}) can no longer be read after a server change. Add it
              again.
            </p>
          ) : null}
          <HowToGetKey />
          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault()
              void run('save')
            }}
          >
            <Label htmlFor="gemini-api-key">API key</Label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                id="gemini-api-key"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder="AIza…"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                className="font-mono"
              />
              <Button
                type="submit"
                variant="primary"
                disabled={busy !== null || apiKey.trim().length === 0}
                aria-busy={busy === 'save'}
              >
                {busy === 'save' ? spinner : null}
                {busy === 'save' ? 'Checking…' : 'Save'}
              </Button>
            </div>
          </form>
          <p className="flex items-start gap-1.5 text-xs text-[#5a6678]">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            Stored encrypted and only used for your meal estimates. You can remove it any time, or
            revoke it in AI Studio.
          </p>
        </>
      ) : null}

      <p role="status" aria-live="polite" className="text-xs font-semibold text-emerald-700">
        {status}
      </p>
      {error ? (
        <p role="alert" className="text-xs font-semibold text-rose-700">
          {error}
        </p>
      ) : null}
    </Card>
  )
}
