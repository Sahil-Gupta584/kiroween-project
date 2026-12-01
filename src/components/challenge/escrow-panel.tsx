import { useState } from 'react'
import { ExternalLink, Wallet } from 'lucide-react'
import type { DashboardView } from '#/lib/server/challenges'
import { prepareDeposit } from '#/lib/server/challenges'
import { depositWithPhantom, runEscrowAction } from '#/lib/escrow/deposit-client'
import { PHANTOM_INSTALL_URL, explorerUrl, usePhantomWallet } from '#/lib/escrow/phantom'
import { formatUSDC, shortAddress } from '#/lib/format'
import { Button } from '#/components/ui/button'
import { Card } from '#/components/ui/card'

const FAUCET_URL = 'https://faucet.circle.com'

export function DevnetNotice() {
  return (
    <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
      Solana devnet: stakes are free test USDC with no real value. Get some from the{' '}
      <a href={FAUCET_URL} target="_blank" rel="noreferrer" className="font-bold underline">
        Circle faucet
      </a>{' '}
      (choose Solana Devnet). No SOL needed; we pay network fees. Switch Phantom to devnet
      (Settings → Developer settings → Testnet mode).
    </p>
  )
}

function useAction(onDone: () => void) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function run(label: string, action: () => Promise<unknown>) {
    setBusy(true)
    setError(null)
    try {
      await action()
      onDone()
    } catch (cause) {
      console.error(`[escrow] ${label} failed:`, cause)
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}

export function PendingDepositCard({ onFunded }: { onFunded: () => void }) {
  const wallet = usePhantomWallet()
  const action = useAction(onFunded)

  async function deposit() {
    const address = wallet.address ?? (await wallet.connect())
    if (!address) return
    const prepared = await prepareDeposit({ data: { walletAddress: address } })
    await depositWithPhantom(prepared)
  }

  return (
    <Card className="space-y-3 border-amber-200 bg-amber-50 p-5 text-amber-900">
      <p className="text-sm font-bold">Deposit not completed.</p>
      <p className="text-xs text-amber-800/80">
        Your challenge is saved. Sign the deposit in Phantom to lock the stake in escrow and open
        Day 1.
      </p>
      {wallet.available ? (
        <Button
          variant="primary"
          className="w-full"
          disabled={action.busy || wallet.connecting}
          onClick={() => void action.run('deposit', deposit)}
        >
          <Wallet className="size-4" /> {action.busy ? 'Waiting for Phantom…' : 'Sign deposit'}
        </Button>
      ) : (
        <a href={PHANTOM_INSTALL_URL} target="_blank" rel="noreferrer" className="text-xs font-bold underline">
          Install Phantom to deposit
        </a>
      )}
      {action.error || wallet.error ? (
        <p role="alert" className="text-xs font-semibold text-rose-700">
          {action.error ?? wallet.error}
        </p>
      ) : null}
      <DevnetNotice />
    </Card>
  )
}

export function EscrowPanel({
  escrow,
  walletAddress,
  onChanged,
}: {
  escrow: NonNullable<DashboardView['escrow']>
  walletAddress: string | null
  onChanged: () => void
}) {
  const wallet = usePhantomWallet()
  const action = useAction(onChanged)
  const wrongWallet = Boolean(wallet.address && walletAddress && wallet.address !== walletAddress)

  async function ensureWallet() {
    const address = wallet.address ?? (await wallet.connect())
    if (!address) throw new Error('Connect Phantom first.')
    if (walletAddress && address !== walletAddress) {
      throw new Error(`Switch Phantom to the deposit wallet ${shortAddress(walletAddress)}.`)
    }
  }

  return (
    <Card className="space-y-4 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#2b66f2]">
          On-chain escrow
        </span>
        <a
          href={explorerUrl('address', escrow.escrowAddress, escrow.cluster)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-xs font-bold text-[#5a6678] hover:text-[#2b66f2]"
        >
          {shortAddress(escrow.escrowAddress)} <ExternalLink className="size-3" />
        </a>
      </div>

      <p className="text-xs text-[#5a6678]">
        Claim pays out every completed day to your wallet. Missed days go to the treasury. Our
        server records completed days on-chain after verifying your workout.
      </p>

      {escrow.claimableUnits > 0 ? (
        <Button
          variant="primary"
          className="w-full"
          disabled={action.busy}
          onClick={() =>
            void action.run('claim', async () => {
              await ensureWallet()
              await runEscrowAction('claim')
            })
          }
        >
          {action.busy
            ? 'Waiting for Phantom…'
            : `Claim ${formatUSDC(escrow.claimableUnits)} (${escrow.claimableDays} day${escrow.claimableDays === 1 ? '' : 's'})`}
        </Button>
      ) : null}

      {escrow.closable ? (
        <Button
          variant="secondary"
          className="w-full"
          disabled={action.busy}
          onClick={() =>
            void action.run('close', async () => {
              await ensureWallet()
              await runEscrowAction('close')
            })
          }
        >
          Close escrow and reclaim the account deposit
        </Button>
      ) : null}

      {wrongWallet && walletAddress ? (
        <p className="text-xs font-semibold text-amber-800">
          Phantom is on a different wallet. Switch to {shortAddress(walletAddress)} to claim.
        </p>
      ) : null}
      {action.error ? (
        <p role="alert" className="text-xs font-semibold text-rose-700">
          {action.error}
        </p>
      ) : null}
      {escrow.depositSignature ? (
        <a
          href={explorerUrl('tx', escrow.depositSignature, escrow.cluster)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-xs font-bold text-[#5a6678] hover:text-[#2b66f2]"
        >
          View deposit transaction <ExternalLink className="size-3" />
        </a>
      ) : null}
      <DevnetNotice />
    </Card>
  )
}
