# Solana Escrow — Design

> **Amendment (USDC).** Stakes are SPL USDC held in a vault token account at PDA
> `["vault", challenge]`, whose authority is the challenge PDA; payouts use `transfer_checked`,
> not lamport moves. Config adds `mint`; Challenge adds `mint`, `rent_payer` and `vault_bump`.
> The verifier is fee payer and rent payer for every transaction, and `close_challenge` returns
> rent to `rent_payer`. DB columns are `dailyStakeUnits` / `totalStakeUnits`. `codec.ts` and
> `lib.rs` are the source of truth where this document still says lamports.

## 1. Program: `habit_stakes_escrow` (Anchor, `solana/`)

### Accounts

| Account     | Seeds                                         | Fields                                                                                                                 |
| ----------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `Config`    | `["config"]`                                  | `admin`, `verifier`, `treasury` (Pubkey), `bump`                                                                       |
| `Challenge` | `["challenge", user, challengeId (16 bytes)]` | `user`, `challenge_id [u8;16]`, `daily_stake u64`, `total_days u16`, `day1_deadline i64`, `completed`/`claimed`/`forfeited` bitmaps `[u8;46]`, `bump` |

The challenge account itself holds the stake lamports (on top of its rent deposit). 46 bytes per
bitmap covers 365 days.

### Instructions

| Instruction              | Signers                | Effect                                                                                   |
| ------------------------ | ---------------------- | ---------------------------------------------------------------------------------------- |
| `initialize_config`      | admin                  | creates `Config`                                                                         |
| `update_config`          | admin                  | changes verifier/treasury                                                                |
| `create_challenge`       | user (payer), verifier | creates `Challenge`, transfers `daily_stake × total_days` from user                      |
| `record_completion(day)` | verifier               | sets `completed[day]` if not forfeited and `now ≤ deadline(day) + grace`                 |
| `claim`                  | user                   | pays every `completed && !claimed` day to the user, marks them claimed                   |
| `forfeit_day(day)`       | anyone                 | if `!completed && now > deadline(day) + grace`: marks forfeited, pays stake to treasury  |
| `close_challenge`        | user                   | if every day is claimed or forfeited: closes the account, rent to user                   |

`deadline(d) = day1_deadline + (d − 1) × 86 400`, `grace = 7 200 s`.

Payouts move lamports directly from the program-owned challenge account (`try_borrow_mut_lamports`),
which is allowed because the program owns it.

## 2. Encoding (no IDL dependency)

The TypeScript side builds instructions and decodes accounts by hand, so the app does not depend
on an IDL file existing before the first `anchor build`:

- Instruction data = `sha256("global:<name>")[0..8]` ‖ Borsh-encoded args.
- Account data = `sha256("account:<Name>")[0..8]` ‖ Borsh-encoded fields in declaration order.

`src/lib/escrow/codec.ts` holds this and is unit-tested.

## 3. App flows

### Setup → deposit

1. `prepareDeposit` server fn: validates input, upserts the `pending_charge` challenge, sets
   `activatedAt = now`, computes the day windows, builds the `create_challenge` transaction
   (fee payer = user wallet, fresh blockhash), stores the serialized message hash, returns the
   unsigned transaction (base64).
2. Client: Phantom `signTransaction` (sign only; Phantom must sign before other signers).
3. `submitDeposit` server fn: deserializes, checks the message hash, adds the verifier signature,
   sends, confirms, re-reads the challenge account, activates the challenge and inserts day rows.
4. Dashboard recovery: a `pending_charge` challenge whose on-chain account exists is activated on
   load.

### Completing a day

`completeDay` keeps every existing check, then calls `recordCompletionOnChain(day)` (verifier is
fee payer) before the database transaction. `AlreadyCompleted` from the program is treated as
success.

### Dashboard

`getDashboard` reads the challenge account, submits `forfeit_day` for each lapsed, unresolved day
(best effort, errors logged), and returns on-chain bitmaps + amounts. Claim and close run in the
browser through Phantom `signAndSendTransaction`; the dashboard refetches after confirmation.

## 4. Data model changes (migration required, not run automatically)

`challenge`:

- add `walletAddress`, `escrowAddress`, `depositSignature` (unique), `depositMessageHash`,
  `routine` (jsonb, replaces the routine JSON currently stored in `kelviqCustomerId`)
- `dailyStakeAmount` / `totalCommitmentAmount` (USD int) → `dailyStakeLamports` /
  `totalStakeLamports` (bigint)
- drop `kelviqCheckoutSessionId`, `kelviqCheckoutUrl`, `kelviqOrderId`, `kelviqCustomerId`,
  `settlementRefundId`, `settlementStatus`
- `user.kelviqCustomerId` dropped; `kelviq_event` table dropped

Status values stay: `pending_charge` = awaiting deposit, `active`, `settled` = closed.

## 5. Environment

Server: `SOLANA_RPC_URL` (default devnet), `SOLANA_PROGRAM_ID`, `SOLANA_VERIFIER_SECRET_KEY`
(JSON byte array from `solana-keygen`). Client: `VITE_SOLANA_RPC_URL`, `VITE_SOLANA_PROGRAM_ID`,
`VITE_SOLANA_CLUSTER=devnet`. Treasury is read from the on-chain config.

## 6. Risks

- The Anchor program can't be compiled on this Windows machine without WSL; it is unverified until
  `anchor build` and `anchor test` run.
- Phantom may add instructions when it signs; signing before the verifier (step 2) avoids
  invalidating the verifier signature, and the message-hash check rejects a changed transaction.
- The verifier wallet needs devnet SOL for fees (`record_completion`, `forfeit_day`, deposits).
