import { prepareEscrowAction, submitDeposit, submitEscrowAction } from '#/lib/server/challenges'
import { signWithPhantom } from './phantom'

// The wallet signs first; the server checks the transaction, adds the verifier signature (the
// verifier pays every fee, so users need no SOL) and submits it.
export async function depositWithPhantom(prepared: {
  challengeId: string
  transaction: string | null
}): Promise<void> {
  if (!prepared.transaction) return // already funded on-chain
  const signedTransaction = await signWithPhantom(prepared.transaction)
  await submitDeposit({ data: { challengeId: prepared.challengeId, signedTransaction } })
}

export async function runEscrowAction(kind: 'claim' | 'close'): Promise<string> {
  const { transaction, actionToken } = await prepareEscrowAction({ data: { kind } })
  const signedTransaction = await signWithPhantom(transaction)
  const { signature } = await submitEscrowAction({
    data: { kind, signedTransaction, actionToken },
  })
  return signature
}
