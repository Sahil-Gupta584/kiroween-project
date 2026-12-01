# Solana Escrow — Tasks

- [x] 1. Spec (this folder)
- [x] 2. Anchor program in `solana/` (config, create, record, claim, forfeit, close) — written,
      **not compiled** (needs WSL)
- [x] 3. TypeScript codec + PDA helpers with unit tests (`src/lib/escrow/codec.ts`)
- [x] 4. Server escrow module: verifier keypair, transaction building, submit, record, forfeit, read
- [x] 5. Schema change (lamports, wallet/escrow fields, `routine` jsonb, drop Kelviq)
- [ ] 5b. Generate the migration interactively (`npm run db:generate`; see HANDOFF.md) and apply it
- [x] 6. Server functions: `createChallenge`/`prepareDeposit`/`submitDeposit`, on-chain
      `record_completion` in `completeDay`, dashboard reads chain + lazy forfeits
- [x] 7. Client: Phantom connect, sign deposit, claim, close; SOL formatting; devnet notice
- [x] 8. Remove Kelviq: SDK, `src/lib/kelviq`, webhook route, cron route, `kelviq_event`, env vars,
      steering doc, single-refund settlement module and its tests
- [x] 9. Update steering + HANDOFF
- [ ] 10. (Needs WSL) `anchor build`, `cargo test`, `anchor keys sync`, deploy to devnet,
      `npm run escrow:init-config -- <TREASURY_WALLET>`
- [ ] 11. End-to-end test on devnet with Phantom: deposit → record a day → claim → let a day lapse
      → forfeit → close

## Manual (owner)

- [ ] Install WSL, then the Solana CLI and Anchor inside it
- [ ] Create the verifier keypair; fund it and the deploy wallet with devnet SOL
- [ ] Set `SOLANA_*` env vars
- [ ] Run the database migration after reviewing the generated SQL
