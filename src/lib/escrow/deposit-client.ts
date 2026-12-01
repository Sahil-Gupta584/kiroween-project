import {
  confirmEscrowAction,
  prepareEscrowAction,
  submitDeposit,
} from '#/lib/server/challenges'
import { signAndSendWithPhantom, signWithPhantom } from './phantom'

// The wallet signs first; the server checks the transaction, adds the verifier signature and
// submits it, then activates the challenge.
export async function depositWithPhantom(prepared: {
  challengeId: string
  transaction: string | null
}): Promise<void> {
  if (!prepared.transaction) return // already funded on-chain
  const signedTransaction = await signWithPhantom(prepared.transaction)
  await submitDeposit({ data: { challengeId: prepared.challengeId, signedTransaction } })
}

export async function runEscrowAction(kind: 'claim' | 'close'): Promise<string> {
  const { transaction } = await prepareEscrowAction({ data: { kind } })
  const signature = await signAndSendWithPhantom(transaction)
  await confirmEscrowAction({ data: { signature } })
  return signature
}
