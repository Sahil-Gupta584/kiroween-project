# How Kiro was used

StakeFit was built in the **Kiro IDE**, spec-first, with steering docs, hooks and property-based
tests. Everything below is in this repo under `.kiro/` and `src/**/*.test.ts`.

## Spec-driven development

There are two specs, because the payment layer was replaced halfway through and got its own:

- **`.kiro/specs/habit-stakes/`**: the product (challenge setup, local-midnight deadlines,
  MediaPipe verification, auth).
- **`.kiro/specs/solana-escrow/`**: the on-chain escrow that replaced the card payment provider.

Each went requirements → design → tasks, and no code was written until the requirements were
agreed. That paid off immediately. Writing requirements meant checking the brief against real
docs, and several "facts" in the original brief turned out to be wrong: a webhook event that
doesn't exist, a refund window that isn't documented, and InteractionKit being a Python desktop
app that can't run on serverless hosting. Each wrong fact was fixed in the spec before it became
code. Open questions (the late-night start rule, stake granularity, sign-in methods, which
exercises get their own detector) were listed in the requirements and answered one by one.

When the payment design changed, the solana-escrow spec was written first. It defines the trust
model (the program can't see the camera, so a server "verifier" key records completed days) and
a deadline rule the program can enforce without knowing timezones:
`day1Deadline + (d − 1) × 86 400 s`, with 2 hours of grace for DST. The tasks file then tracked
each step from the Anchor program to the devnet deploy.

Compared with vibe coding, the spec gave every change a fixed target. When Kiro rewrote the
server functions for Solana, the requirements already said what each one must reject (a changed
transaction, a day recorded twice, a forfeit before the deadline), so those became tests instead of
surprises.

## Steering

`.kiro/steering/` (all `inclusion: auto`):

- **architecture.md**: the three trust domains (browser, server with the verifier key, program),
  and the rule that the hand-written instruction encoding must change together with the Rust
  program.
- **vision-conventions.md**: how to add an exercise detector: a pure evaluator, registration, the
  anti-cheat guards every exercise must keep, and a test.
- **testing.md**: the invariants that must stay green, and "never weaken an invariant test to make a
  change pass".

Plus `AGENTS.md` at the root for workspace conventions: error-handling style, form rules, never
editing the generated route tree, and asking before database migrations.

The steering that made the biggest difference was the explicit trust boundary. With it, Kiro kept
camera code client-side and payout authority server-side without being reminded each time.

## Hooks

`.kiro/hooks/`:

- **vision-test-on-save**: saving anything in `src/lib/vision/` runs the vision tests, so tuning
  a rep threshold is checked against the synthetic landmark sequences immediately.
- **escrow-sync-on-save**: saving the Rust program or anything in `src/lib/escrow/` runs the codec
  unit and property tests. The app encodes instructions and decodes accounts by hand (it doesn't
  depend on an IDL), so this is the guard against the TypeScript and Rust layouts drifting apart.

## Property-based testing

`fast-check` property tests cover the three places where a bug would cost a user money:

- **`src/lib/escrow/codec.property.test.ts`**: any valid on-chain account survives encode → decode
  unchanged. Claimed + forfeited + held always equals the deposit. A day is never forfeitable
  before its deadline plus grace, or after it was completed, and the forfeitable set only grows
  over time. An account is closable exactly when every day is paid out or forfeited.
- **`src/lib/challenge/windows.property.test.ts`**: across 12 timezones (including Lord Howe's
  30-minute DST and Chatham's +13:45 offset), day windows are back-to-back on consecutive local
  dates, and every full day is 23–25 hours. The key one: the program's coarse deadline plus 2 hours
  of grace never ends before the user's real local midnight, so the program can't forfeit a day
  that is still open. That property is what the escrow's deadline design rests on. Unit tests
  only checked two DST dates in one timezone; the property test checks hundreds of generated
  instants across all of them.
- **`src/lib/challenge/math.property.test.ts`**: the ledger balances for any reachable mix of
  completed and missed days.

These complement the example-based unit tests (day windows, state transitions, each exercise
detector) and a live **devnet integration test** (`src/lib/escrow/devnet.integration.test.ts`)
that runs the deposit, record, retry, forfeit-rejection and claim flow against the deployed
program.

## Experimentation

Some of what Kiro built was thrown away, and that was part of the process:

- **Payments went Kelviq → Solana.** The first version used a card merchant of record with one
  refund at the end. Moving to a Solana escrow removed the single-refund design entirely, because
  per-day payouts cost a fraction of a cent on-chain.
- **A contactless-vitals "anti-cheat" was removed.** An earlier iteration displayed heart-rate and
  spoof-detection readings. On review they were simulated, not measured, so they were deleted
  rather than shipped as a claim the app couldn't back up.
- **Building the program on Windows.** Kiro drove the Solana toolchain inside WSL through scripts
  in `solana/scripts/`. It also handled the real problems that came up: a platform-tools download
  truncated by a full disk, and a dependency that needed a newer Cargo than the Solana build tools
  ship. The lockfile is pinned for that Cargo version, and the reason is documented in
  `programs/habit-stakes-escrow/Cargo.toml`.

## Kiro features not used

No MCP servers, custom agents or Kiro Crew were used for this project.
