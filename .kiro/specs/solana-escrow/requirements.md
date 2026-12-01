# Solana Escrow — Requirements

> Status: AGREED. Replaces every Kelviq payment requirement in `../habit-stakes/requirements.md`
> (FR-2, FR-3, FR-8, the Kelviq parts of FR-4 and FR-9, and the USD currency decision). Everything
> else in that spec (challenge config, local-calendar day windows, MediaPipe verification, auth)
> still applies.

> **Amendment (USDC).** The stake token is now Circle devnet USDC
> (`4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`, 6 decimals), not native SOL. Wherever this
> spec says SOL or lamports, read USDC and base units (1 dollar = 1,000,000). Stakes are whole
> dollars, $1–$100 a day. The verifier pays every fee and account deposit, so users need no SOL;
> claim and close are signed by the wallet and then co-signed and submitted by the server.

## 1. Why

The stake pot moves from Kelviq (card payment + one refund) to a Solana program that holds the
stake and pays it back day by day. Solana fees are a fraction of a cent, so the single-settlement
design (which existed to avoid per-refund card fees) is no longer needed.

## 2. Decisions

- **Chain:** Solana **devnet** for the hackathon. The same program can be deployed to mainnet.
- **Token:** native **SOL**. Amounts are stored and computed in lamports (1 SOL = 10⁹ lamports).
- **Wallet:** Phantom. Sign-in stays Google + magic link (Better Auth); the wallet is connected
  only to deposit and claim.
- **Custody:** stakes sit in a program-owned account per challenge, never in a personal wallet.
- **Forfeits:** go to a treasury wallet set in the program config (the owner's wallet).
- **No paywall:** no trial, no purchase. The only payment is the stake.
- **No cron:** payouts are pulled by the user (Claim); forfeits are swept lazily when a dashboard
  loads, or manually by the treasury owner.
- **Kelviq is removed completely** (code, env vars, tables, webhooks, cron).

## 3. Trust model (must be stated in the UI and the README)

The program cannot see the camera. Our server holds a **verifier** keypair; a day only counts as
completed when the verifier records it on-chain. Users therefore trust the operator to record
honest completions. The program guarantees the rest: funds can only go to the user (completed
days) or the treasury (missed days), each day pays out once, and nobody can withdraw a day's
stake before its deadline.

## 4. Functional requirements

### ER-1 Program config

- One config account holds `admin`, `verifier` and `treasury` public keys.
- Only `admin` can change `verifier` or `treasury`.

### ER-2 Deposit (activates the challenge)

- Setup collects the existing challenge fields plus a **daily stake in SOL** (minimum 0.01 SOL,
  2 decimals) and the connected wallet address.
- The server builds a `create_challenge` transaction: challenge id, daily stake (lamports), total
  days, and Day 1's deadline computed from the user's pinned timezone and Today/Tomorrow choice.
- The user signs it in Phantom. The server checks the signed transaction is byte-for-byte the one
  it built, adds the verifier signature, submits it, and activates the challenge once it confirms.
- The program moves `dailyStake × totalDays` lamports from the user into the challenge account.
- If the browser disconnects after submitting, the dashboard activates the challenge when it
  finds the on-chain account.

### ER-3 Recording a completed day

- After `completeDay` passes the existing server checks (session token, window, reps, duration),
  the server submits `record_completion(day)` signed by the verifier, then marks the day
  completed in the database.
- Retrying after a partial failure must not fail: an "already completed" error from the program
  counts as success.
- The program rejects recording a day more than `DEADLINE_GRACE` after its coarse deadline.

### ER-4 Claim

- The dashboard shows the claimable amount: completed days not yet claimed, read from chain.
- **Claim** sends one `claim` transaction signed only by the user's wallet; the program pays every
  completed, unclaimed day in one transfer.

### ER-5 Forfeit

- `forfeit_day(day)` is permissionless after the day's coarse deadline plus grace, and only if the
  day was not completed. It moves that day's stake to the treasury.
- When a dashboard loads, the server submits `forfeit_day` for that challenge's lapsed days.
  (A challenge whose owner never opens the dashboard keeps its lapsed stakes locked in escrow,
  where nobody can claim them, until someone sweeps them.)

### ER-6 Close

- Once every day is claimed or forfeited, the user can close the challenge account and get its
  rent deposit back. The database challenge moves to `settled`.

### ER-7 Dashboard

- Show total staked, claimed, claimable, forfeited, and remaining, in SOL, from on-chain state.
- Show a "devnet, test SOL only" notice and a link to the devnet faucet.
- Link each challenge account and transaction to Solana Explorer (devnet).

## 5. Invariants

- Program: `claimed ⊆ completed`, `completed ∩ forfeited = ∅`, each day paid out at most once.
- `paid to user + paid to treasury + held ≤ dailyStake × totalDays` at all times.
- A day can be forfeited only after `deadline + grace` and only if not completed.
- A day can be recorded completed only up to `deadline + grace`.
- The verifier secret key exists only in server env and never reaches the client or logs.

## 6. Coarse on-chain deadlines

Local-midnight deadlines depend on the timezone and DST, which the program can't compute. The
program stores Day 1's deadline and uses `day1Deadline + (d − 1) × 86 400` for day `d`. DST
shifts local midnight by at most one hour, so a grace of **2 hours** guarantees the program never
forfeits a day that is still open locally. The server keeps enforcing the exact local window.

## 7. Out of scope

Mainnet deployment, USDC/SPL tokens, wallets other than Phantom, sign-in with wallet, paywall or
trial, sending forfeits anywhere other than the treasury.
