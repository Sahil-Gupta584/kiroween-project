import { useCallback, useEffect, useState } from 'react'
// The npm `buffer` polyfill, not `node:buffer`: this module runs in the browser.
// eslint-disable-next-line node/prefer-node-protocol
import { Buffer } from 'buffer'
import { Transaction } from '@solana/web3.js'

// Phantom injects `window.phantom.solana`. Only Phantom is supported in this build.

type PhantomPublicKey = { toString: () => string }

type PhantomProvider = {
  isPhantom?: boolean
  publicKey: PhantomPublicKey | null
  connect: (options?: { onlyIfTrusted?: boolean }) => Promise<{ publicKey: PhantomPublicKey }>
  disconnect: () => Promise<void>
  signTransaction: (transaction: Transaction) => Promise<Transaction>
  signAndSendTransaction: (transaction: Transaction) => Promise<{ signature: string }>
  on: (
    event: 'connect' | 'disconnect' | 'accountChanged',
    handler: (key?: unknown) => void,
  ) => void
  removeListener?: (event: string, handler: (key?: unknown) => void) => void
}

export function getPhantom(): PhantomProvider | null {
  if (typeof window === 'undefined') return null
  const provider = (window as { phantom?: { solana?: PhantomProvider } }).phantom?.solana
  return provider?.isPhantom ? provider : null
}

export const PHANTOM_INSTALL_URL = 'https://phantom.com/download'

export function usePhantomWallet() {
  const [available, setAvailable] = useState(false)
  const [address, setAddress] = useState<string | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const provider = getPhantom()
    setAvailable(Boolean(provider))
    if (!provider) return

    const sync = () => setAddress(provider.publicKey ? provider.publicKey.toString() : null)
    provider.on('connect', sync)
    provider.on('disconnect', sync)
    provider.on('accountChanged', sync)
    // Reconnects silently only if the user already approved this site.
    provider.connect({ onlyIfTrusted: true }).then(sync, () => sync())

    return () => {
      provider.removeListener?.('connect', sync)
      provider.removeListener?.('disconnect', sync)
      provider.removeListener?.('accountChanged', sync)
    }
  }, [])

  const connect = useCallback(async () => {
    const provider = getPhantom()
    if (!provider) {
      setError('Phantom is not installed in this browser.')
      return null
    }
    setConnecting(true)
    setError(null)
    try {
      const { publicKey } = await provider.connect()
      const next = publicKey.toString()
      setAddress(next)
      return next
    } catch (cause) {
      console.error('[wallet] connect failed:', cause)
      setError('Phantom did not connect. Approve the connection request and try again.')
      return null
    } finally {
      setConnecting(false)
    }
  }, [])

  return { available, address, connecting, error, connect }
}

function decodeTransaction(base64: string): Transaction {
  return Transaction.from(Buffer.from(base64, 'base64'))
}

// Sign only; the server adds the verifier signature and submits.
export async function signWithPhantom(base64: string): Promise<string> {
  const provider = getPhantom()
  if (!provider) throw new Error('Phantom is not installed in this browser.')
  const signed = await provider.signTransaction(decodeTransaction(base64))
  return signed.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64')
}

export async function signAndSendWithPhantom(base64: string): Promise<string> {
  const provider = getPhantom()
  if (!provider) throw new Error('Phantom is not installed in this browser.')
  const { signature } = await provider.signAndSendTransaction(decodeTransaction(base64))
  return signature
}

export function explorerUrl(kind: 'address' | 'tx', value: string, cluster: string): string {
  return `https://explorer.solana.com/${kind}/${value}?cluster=${encodeURIComponent(cluster)}`
}
