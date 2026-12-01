---
inclusion: auto
name: testing
description: The invariant and state-machine tests that must stay green for Habit-Stakes
---

# Testing

Domain logic is pure and unit-tested with Vitest in `src/lib/challenge/*.test.ts`,
`src/lib/escrow/*.test.ts` and `src/lib/vision/**/*.test.ts`. These must stay green for any change
to the rules:

- **Challenge math** (`math.test.ts`): totals and the `wonBack + forfeited + remaining == total`
  invariant (amounts in lamports).
- **Day windows** (`windows.test.ts`): local-calendar-day boundaries across timezones, the
  Today/Tomorrow start, and DST (23h spring-forward / 25h fall-back).
- **Rep/set state transitions** (`state.test.ts`): locked → pending → completed | forfeited;
  completed is irreversible; out-of-window completion is rejected.
- **Forfeiture rules** (`state.test.ts`): a pending day lapses to forfeited past its deadline.
- **Escrow encoding and ledger** (`escrow/codec.test.ts`): Anchor discriminators, Borsh argument
  layout, account round-trip, which days can be forfeited (deadline + grace), when the account
  can close, and program error codes. This is what keeps the app and the Rust program in sync.
- **Exercise detection** (`vision/exercises/*.test.ts`): each rep state machine against synthetic
  landmark sequences.
- **Rep counter** (`rep-counter.test.ts`): a held cycle counts a rep; a too-short cycle does not;
  low-confidence frames do not advance state.
- **Liveness** (`liveness.test.ts`): duplicate frames and long gaps are rejected.

The Solana program has its own Rust unit tests: `cargo test` in `solana/programs/habit-stakes-escrow`.

Run with `npm test`. Typecheck with `npx tsc --noEmit`. Never weaken an invariant test to make a
change pass - fix the logic instead.
