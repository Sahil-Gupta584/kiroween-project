import { createFileRoute } from '@tanstack/react-router'
import { GeminiKeyCard } from '#/components/ai/gemini-key-card'

export const Route = createFileRoute('/_protected/settings')({
  component: SettingsPage,
})

function SettingsPage() {
  return (
    <div className="space-y-5">
      <h1 className="font-display text-3xl font-extrabold tracking-tight text-[#0d1b2a]">
        Settings
      </h1>
      <GeminiKeyCard />
    </div>
  )
}
