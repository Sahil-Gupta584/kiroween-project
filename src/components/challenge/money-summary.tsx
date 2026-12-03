import type { DashboardView } from '#/lib/server/challenges'
import { formatUSDC } from '#/lib/format'
import { Card } from '#/components/ui/card'

// Three independent numbers: what is still in escrow, what came back, what was lost. The total
// stake is their sum and is already in the challenge header.
export function MoneySummary({
  totals,
  escrow,
}: {
  totals: DashboardView['totals']
  escrow: DashboardView['escrow']
}) {
  // On-chain amounts win when the escrow account is readable; otherwise fall back to the ledger.
  const held = escrow ? escrow.heldUnits : totals.remainingAmount
  const wonBack = escrow ? escrow.claimedUnits : totals.wonBackBalance
  const forfeited = escrow ? escrow.forfeitedUnits : totals.forfeitedBalance
  const claimable = escrow?.claimableUnits ?? 0

  return (
    <div className="grid grid-cols-3 gap-3 sm:gap-4">
      <Cell
        label="In escrow"
        value={formatUSDC(held)}
        detail={claimable > 0 ? `${formatUSDC(claimable)} ready to claim` : undefined}
      />
      <Cell label="Won back" value={formatUSDC(wonBack)} tone={wonBack > 0 ? 'emerald' : 'default'} />
      <Cell label="Forfeited" value={formatUSDC(forfeited)} tone={forfeited > 0 ? 'rose' : 'default'} />
    </div>
  )
}

function Cell({
  label,
  value,
  detail,
  tone = 'default',
}: {
  label: string
  value: string
  detail?: string
  tone?: 'default' | 'emerald' | 'rose'
}) {
  const containerClasses = {
    default: 'border-[#0d1b2a14] bg-white text-[#0d1b2a]',
    emerald: 'border-emerald-500/20 bg-emerald-500/10 text-emerald-800',
    rose: 'border-rose-500/20 bg-rose-50 text-rose-800',
  }[tone]

  const textClasses = {
    default: 'text-[#0d1b2a]',
    emerald: 'text-emerald-700',
    rose: 'text-rose-600',
  }[tone]

  return (
    <Card className={`rounded-2xl p-4 sm:p-5 shadow-xs ${containerClasses}`}>
      <p className="text-[0.68rem] font-bold uppercase tracking-wider text-[#5a6678]">{label}</p>
      <p className={`mt-1 font-mono text-2xl font-extrabold tabular-nums ${textClasses}`}>
        {value}
      </p>
      {detail ? <p className="mt-0.5 text-xs font-semibold text-emerald-700">{detail}</p> : null}
    </Card>
  )
}
