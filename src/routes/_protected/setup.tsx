import { createFileRoute } from '@tanstack/react-router'
import { SetupForm } from '#/components/challenge/setup-form'

export const Route = createFileRoute('/_protected/setup')({
  component: SetupPage,
})

function SetupPage() {
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="font-mono text-xs font-bold uppercase tracking-wider text-[#2b66f2]">
        New challenge
      </h1>
      <SetupForm />
    </div>
  )
}
