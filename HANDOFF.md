# HANDOFF — Habit-Stakes

> Read this first. Payments moved from Kelviq to a Solana escrow program. The payment spec is
> `.kiro/specs/solana-escrow/` (requirements, design, tasks). `.kiro/specs/habit-stakes/` still
> describes challenge setup, day windows, MediaPipe verification and auth, but its Kelviq and
> single-refund sections are superseded.

## TL;DR

Habit-Stakes is a habit-accountability app for the Kiroween hackathon. A user picks exercises,
a daily stake in SOL and a number of days, and deposits the whole pot into a Solana program
(devnet). Each day they complete their reps on camera, our server records that day on-chain and
the user can **claim** that day's stake back to their wallet. Missed days are **forfeited** to the
treasury wallet. MediaPipe in the browser counts the reps.

## Current state

- Web app: `npx tsc --noEmit` clean, `npm test` 56 passing (11 files). Never run end-to-end.
- Solana program (`solana/`): written, **never compiled**. Needs WSL + Anchor on this machine.
- Database migration: **not generated, not applied** (see "Migration" below).
- Kelviq: fully removed (SDK, routes, webhook, cron, table, env vars).
- SmartSpectra: fully removed earlier (it was a fake simulated sensor).

## How the money works

| Step     | Who signs          | What happens                                                                 |
| -------- | ------------------ | ---------------------------------------------------------------------------- |
| Deposit  | user, then server  | `create_challenge` moves `dailyStake × totalDays` into a program account     |
| Complete | server (verifier)  | `record_completion(day)` after `completeDay` passes all checks               |
| Claim    | user               | `claim` pays every completed, unclaimed day to the user's wallet             |
| Forfeit  | anyone             | `forfeit_day(day)` after deadline + 2h grace sends that day to the treasury  |
| Close    | user               | `close_challenge` once every day is claimed or forfeited; rent back to user  |

- No cron. Lapsed days are swept when the user's dashboard loads.
- Trust model: the program can't see the camera, so users trust our **verifier key** to record
  only real completions. Funds can still only go to the user or the treasury.
- On-chain deadlines are coarse: `day1Deadline + (d−1) × 86 400` with 2 hours of grace (covers
  DST). The server enforces the exact local-midnight window.

## Code map

```
solana/programs/habit-stakes-escrow/src/lib.rs   Anchor program (+ Rust unit tests)
src/lib/escrow/codec.ts          byte layouts, discriminators, ledger helpers (unit-tested)
src/lib/escrow/program.ts        instruction builders, PDA helpers (browser + server)
src/lib/escrow/escrow.server.ts  verifier key, build/submit/record/forfeit/read (server-only)
src/lib/escrow/phantom.ts        Phantom hook, sign helpers, explorer links (browser)
src/lib/escrow/deposit-client.ts deposit / claim / close flows (browser)
src/lib/server/challenges*.ts    server functions
src/components/challenge/escrow-panel.tsx  claim, close, deposit retry, devnet notice
scripts/init-escrow-config.mjs   one-time config account setup after deploy
```

If you change the program's accounts, instruction arguments or error order, update `codec.ts`
and its tests in the same change. The app does not use the Anchor IDL.

## Setup still to do (owner)

1. **WSL:** `wsl --install` in an admin PowerShell, restart. Inside WSL install the Solana CLI and
   Anchor 0.31.1 (`avm install 0.31.1`).
2. **Build and test the program** (in WSL, from `solana/`): `anchor build`, then
   `cargo test --manifest-path programs/habit-stakes-escrow/Cargo.toml`, then `anchor keys sync`
   (writes the real program id into `Anchor.toml` and `declare_id!`), then `anchor build` again.
3. **Deploy:** `solana config set --url devnet`, `solana airdrop 2` (or use faucet.solana.com),
   `anchor deploy`. Put the program id in `.env` as `SOLANA_PROGRAM_ID`.
4. **Verifier key:** `solana-keygen new -o verifier.json`, paste the file content into
   `SOLANA_VERIFIER_SECRET_KEY`, fund that address with devnet SOL (it pays fees).
5. **Config:** `npm run escrow:init-config -- <YOUR_TREASURY_WALLET>`.
6. **Migration:** see below.
7. **Phantom:** switch it to devnet (Settings → Developer settings → Testnet mode) and get test SOL.

## Migration

`npm run db:generate` must be run in your own terminal: drizzle-kit asks interactively whether
renamed columns are renames. Answer **"create column"** (not rename) for `dailyStakeLamports`,
`totalStakeLamports`, `walletAddress`, `escrowAddress` and the other new columns: the old ones
held USD or Kelviq ids and can't be converted. Review the SQL in `drizzle/`, then
`npm run db:migrate`. Existing pre-launch challenge rows are not usable after this change.

## Known risks

- The Rust program has not been compiled; expect small Anchor compile fixes.
- Phantom may alter a transaction when signing. The server compares the signed message hash with
  the one it prepared and rejects a mismatch, so the deposit fails loudly rather than silently.
- Forfeits only happen when a dashboard loads. A user who never returns leaves lapsed stakes
  locked in escrow until someone calls `forfeit_day`.
- The phone-replay cheat is still open. The planned fix is a random live prompt mid-set ("raise
  your left hand now") using MediaPipe.

## Commands

```bash
npm test             # vitest
npx tsc --noEmit     # typecheck
npm run lint
npm run generate-routes
```

AGENTS.md conventions still apply, except that it describes the old demo; real payments and
automatic forfeiture are intended now.
