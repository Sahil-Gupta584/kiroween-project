# HANDOFF — Habit-Stakes

> Read this first. Payments moved from Kelviq to a Solana escrow program. The payment spec is
> `.kiro/specs/solana-escrow/` (requirements, design, tasks). `.kiro/specs/habit-stakes/` still
> describes challenge setup, day windows, MediaPipe verification and auth, but its Kelviq and
> single-refund sections are superseded.

## TL;DR

Habit-Stakes is a habit-accountability app for the Kiroween hackathon. A user picks exercises,
a daily stake in whole dollars of devnet USDC and a number of days, and deposits the whole pot
into a Solana program (devnet). The server's verifier wallet pays every fee, so users need no SOL. Each day they complete their reps on camera, our server records that day on-chain and
the user can **claim** that day's stake back to their wallet. Missed days are **forfeited** to the
treasury wallet. MediaPipe in the browser counts the reps.

## Current state

- Web app: `npx tsc --noEmit` clean, `npm test` 84 passing. Not yet run end-to-end with Phantom.
- Solana program: USDC version deployed to devnet as
  `8mRjxKZa4E8aGNiRSaApNJJtGxB8d3g6h8yxfLwv9q5a`, config `DWsgiN9uddGyVJWm7rWhTYW4A7crrt3YREuGtFoupgV3`,
  mint `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` (Circle devnet USDC), treasury = deploy
  wallet `HskX8m6PnYkykTcCU17r2mE6jA5Re1c6wawR6LBi9xgx`. Devnet integration test: 7/7 pass.
  The old SOL program `6yHA9…` is closed.
- Build: `wsl -d Ubuntu -- bash solana/scripts/build-native.sh` (builds in `~/hs-build`, because
  `/mnt/c` is too slow; `--no-idl`; **SBPF v3**). Devnet activated SIMD-0500 at slot 528,768,000,
  which rejects deploying SBPF v0/v1/v2, so this needs Agave CLI >= 4.x
  (`solana/scripts/upgrade-toolchain.sh`; currently 4.4.2, devnet runs 4.5).
  Upgrade: `solana/scripts/upgrade-devnet.sh`. First deploy: `solana/scripts/deploy-devnet.sh`,
  then `scripts/init-escrow-config.mjs` once.
- Sick days: `excuse_day` (verifier only, capped at 1 + totalDays/7, allowed after the deadline
  until the day is forfeited). Checked by the daily cron `/api/cron/health-check` (vercel.json,
  `CRON_SECRET`) from Google Health vitals; the missed-day sweep waits up to 48 h for that check.
  The program upgrade changed the Challenge layout (+46 bytes), so challenges created before it
  can't be read anymore.
- Database migration: generated (`drizzle-kiroween/`), **not applied**.
- Kelviq: fully removed (SDK, routes, webhook, cron, table, env vars).
- SmartSpectra: fully removed earlier (it was a fake simulated sensor).

## How the money works

| Step     | Who signs          | What happens                                                                 |
| -------- | ------------------ | ---------------------------------------------------------------------------- |
| Deposit  | user, then server  | `create_challenge` moves `dailyStake × totalDays` into a program account     |
| Complete | server (verifier)  | `record_completion(day)` after `completeDay` passes all checks               |
| Claim    | user, then server  | `claim` pays every completed, unclaimed day to the user's wallet             |
| Forfeit  | anyone             | `forfeit_day(day)` after deadline + 2h grace sends that day to the treasury  |
| Close    | user, then server  | `close_challenge` once every day is settled; rent back to the verifier       |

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

## Still to do (owner)

1. **Migration:** `npm run db:migrate`. `0000` is already applied (it created the escrow
   tables with lamport column names). `0001_usdc_stake_units.sql` renames `dailyStakeLamports` /
   `totalStakeLamports` to `dailyStakeUnits` / `totalStakeUnits`; values are unchanged. Never
   edit an applied migration: drizzle skips it, which is what caused the "Failed query" error.
2. **Phantom:** switch to devnet (Settings → Developer settings → Testnet mode) and get devnet USDC
   from https://faucet.circle.com (Solana Devnet). No SOL needed.
3. **Keep the verifier funded:** it pays every fee and about 0.004 SOL of rent per challenge
   (returned on close). Top it up from the deploy wallet when it drops below about 0.1 SOL.
4. Vercel deploy (copy `SOLANA_*`, `DATABASE_URL`, `BETTER_AUTH_SECRET`, Google OAuth and
   `APP_URL`), demo video under 3 minutes, Devpost.

## Known risks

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

AGENTS.md conventions still apply, except that it describes the old demo; on-chain escrow and
forfeiture of lapsed days are intended now.
