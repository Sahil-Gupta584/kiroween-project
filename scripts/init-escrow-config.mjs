// One-time setup after deploying the program: creates the config account that names the verifier,
// the treasury and the stake mint (devnet USDC), plus the treasury's USDC account. Run from the
// repo root:
//
//   node --env-file=.env scripts/init-escrow-config.mjs <TREASURY_WALLET_ADDRESS> [ADMIN_KEYPAIR_PATH]
//
// ADMIN_KEYPAIR_PATH defaults to ~/.config/solana/id.json (the wallet that deployed the program).
// The admin pays the account rent and is the only key that can change the config later.

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from '@solana/web3.js'

// Circle's devnet USDC. Override with SOLANA_USDC_MINT for a custom test mint.
const DEVNET_USDC_MINT = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU'

const [treasuryArg, adminPathArg] = process.argv.slice(2)
if (!treasuryArg) {
  console.error('Usage: node --env-file=.env scripts/init-escrow-config.mjs <TREASURY> [ADMIN_KEYPAIR]')
  process.exit(1)
}
for (const name of ['SOLANA_PROGRAM_ID', 'SOLANA_VERIFIER_SECRET_KEY']) {
  if (!process.env[name]) {
    console.error(`${name} is not set.`)
    process.exit(1)
  }
}

const readKeypair = (json) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(json)))
const adminPath = adminPathArg ?? join(homedir(), '.config', 'solana', 'id.json')
const admin = readKeypair(readFileSync(adminPath, 'utf8'))
const verifier = readKeypair(process.env.SOLANA_VERIFIER_SECRET_KEY).publicKey
const treasury = new PublicKey(treasuryArg)
const programId = new PublicKey(process.env.SOLANA_PROGRAM_ID)
const connection = new Connection(
  process.env.SOLANA_RPC_URL ?? 'https://api.devnet.solana.com',
  'confirmed',
)

const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
const mint = new PublicKey(process.env.SOLANA_USDC_MINT ?? DEVNET_USDC_MINT)

const [config] = PublicKey.findProgramAddressSync([Buffer.from('config')], programId)
if (await connection.getAccountInfo(config)) {
  console.error(`Config ${config.toBase58()} already exists. Use update_config to change it.`)
  process.exit(1)
}

// Forfeits are sent to the treasury's USDC account, so it must exist before the first sweep.
const treasuryToken = PublicKey.findProgramAddressSync(
  [treasury.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer()],
  ASSOCIATED_TOKEN_PROGRAM_ID,
)[0]
const createTreasuryToken = new TransactionInstruction({
  programId: ASSOCIATED_TOKEN_PROGRAM_ID,
  keys: [
    { pubkey: admin.publicKey, isSigner: true, isWritable: true },
    { pubkey: treasuryToken, isSigner: false, isWritable: true },
    { pubkey: treasury, isSigner: false, isWritable: false },
    { pubkey: mint, isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
  ],
  data: Buffer.from([1]), // CreateIdempotent
})

const discriminator = createHash('sha256').update('global:initialize_config').digest().subarray(0, 8)
const initializeConfig = new TransactionInstruction({
  programId,
  keys: [
    { pubkey: config, isSigner: false, isWritable: true },
    { pubkey: admin.publicKey, isSigner: true, isWritable: true },
    { pubkey: mint, isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
  ],
  data: Buffer.concat([discriminator, verifier.toBuffer(), treasury.toBuffer()]),
})

const signature = await sendAndConfirmTransaction(
  connection,
  new Transaction().add(createTreasuryToken, initializeConfig),
  [admin],
)
console.log(`Config ${config.toBase58()} created.`)
console.log(`  verifier: ${verifier.toBase58()}`)
console.log(`  treasury: ${treasury.toBase58()} (USDC account ${treasuryToken.toBase58()})`)
console.log(`  mint:     ${mint.toBase58()}`)
console.log(`  tx: ${signature}`)
