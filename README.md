# StakeFit

Stake USDC on your daily workout. Do it on camera and claim the day back. Miss it and lose it.

You choose your exercises, a daily stake in dollars (USDC) and how many days. The whole pot goes into a
**Solana escrow program**, not to us. Every day you finish your sets and reps in front of your
webcam, the day is recorded on-chain and you can **claim** that day's stake straight back to your
wallet. Miss your local midnight and that day's stake goes to the treasury.

Built for the Kiroween 2026 **Frankenstein** category: in-browser computer vision (MediaPipe pose
and hand tracking, from the [Kiro-InteractionKit](https://github.com/Harpita-P/Kiro-InteractionKit)
approach), a Solana smart contract and timezone-exact calendar deadlines, stitched into one app.

> **Devnet build.** Stakes are free devnet USDC with no real value. You never need SOL: our
> server's verifier wallet pays every network fee and account deposit.

- **Program (devnet):** [`8mRjxKZa4E8aGNiRSaApNJJtGxB8d3g6h8yxfLwv9q5a`](https://explorer.solana.com/address/8mRjxKZa4E8aGNiRSaApNJJtGxB8d3g6h8yxfLwv9q5a?cluster=devnet)
- **How Kiro was used:** [KIRO.md](./KIRO.md)

## How the money works

| Step          | Who signs              | What the program does                                                           |
| ------------- | ---------------------- | ------------------------------------------------------------------------------- |
| Deposit       | your wallet + verifier | Moves `stake × days` USDC from your wallet into a program-owned vault           |
| Complete day  | verifier (our server)  | Marks the day completed, only before its deadline                               |
| Claim         | your wallet            | Pays every completed, unclaimed day back to you                                 |
| Sick day      | verifier (our server)  | Marks the day excused: the workout is optional and the stake is claimable       |
| Missed day    | anyone                 | After the deadline + 2 h grace, sends that day's stake to the treasury          |
| Close         | your wallet + verifier | When every day is settled, closes the accounts; rent returns to whoever paid it |

Each day ends in exactly one state: **completed**, **excused** (sick) or **forfeited**. Sick days
are capped at one plus one per week of the challenge (2 for a 7-day challenge).

**What you trust:** the program can't see your camera or your watch, so our server's verifier key
decides which days count as completed or sick, after checking the workout or the vitals. **What you don't have to trust:** the
program only ever pays a day's stake to you or to the treasury, each day settles once, and nothing
can be forfeited before its deadline. Anyone can check every step on Solana Explorer.

## Camera verification

MediaPipe runs in the browser, and no video is recorded or uploaded. Each exercise (squat, push-up,
leg raise, jumping jack, hand gesture) is a rep state machine with minimum rep duration, landmark
confidence thresholds and frame-continuity checks. The server then checks a signed session token,
the day's window in your timezone, the rep total and a plausible session length before it
records the day on-chain.

## Sick days from your wearable

Connect Google Health on `/dashboard/sleep` (a separate consent; sign-in only asks for name and
email). A daily cron (`/api/cron/health-check`, see `vercel.json`) reads resting heart rate and
nightly skin temperature from your Fitbit or Pixel Watch through the
[Google Health API](https://developers.google.com/health), the successor to the Fitbit Web API.
A day counts as sick when resting heart rate is at least 5 bpm above your 14-day median **and**
skin temperature is at least 0.8 °C above your baseline. The server then excuses that day on-chain
and the calendar marks it with the vitals that triggered it. The missed-day sweep waits up to
48 hours for this check, so a sick day isn't forfeited first.

Without a wearable, set `HEALTH_SAMPLE_DATA=true`: the app shows generated vitals labeled
"Sample data", with Day 1 of the challenge as the sick day. Google Health doesn't let apps write
heart rate or temperature, so sample data can't go through the real API.

## Calories: eaten vs burned

`/dashboard/calories` logs meals three ways: a **photo** or a **description** ("2 rotis, dal and
rice"), which Gemini turns into foods with estimated calories and macros, or a **calorie number**
typed directly. AI estimates are always shown as an editable list and only saved after review.
Photos are shrunk in the browser, sent once for the estimate and never stored. Calories burned
come from Google Health (`total-calories`), so the page shows eaten vs burned per day. Food is
self-reported, so it never affects a stake.

AI estimates use **your own Google AI Studio key**, added in Settings or right on the Calories page.
The key is checked with Google before it's saved, stored encrypted (AES-256-GCM), and only its
last 4 characters ever reach the browser. An operator can set `GEMINI_API_KEY` as a shared
fallback, capped at 30 estimates per user per day.

## Try it

1. Install [Phantom](https://phantom.com/download) and switch it to devnet (Settings → Developer
   settings → Testnet mode).
2. Get free devnet USDC from [faucet.circle.com](https://faucet.circle.com) (choose Solana
   Devnet). No SOL needed.
3. Sign in, build your challenge, sign the deposit, record a workout, then claim.

## Run locally

```bash
npm install
cp .env.example .env     # fill in DATABASE_URL, BETTER_AUTH_SECRET, Google OAuth, SOLANA_*
npm run db:migrate
npm run dev              # camera needs localhost or HTTPS
```

Checks:

```bash
npm test                 # unit + property-based tests
npx tsc --noEmit         # typecheck
ESCROW_DEVNET=1 npx dotenv -e .env -- npx vitest run src/lib/escrow/devnet   # live devnet test
```

### Building and deploying the program (WSL / Linux)

Devnet only accepts SBPF v3 programs (SIMD-0500), which needs Agave CLI 4.x or newer.

```bash
bash solana/scripts/setup-devnet.sh        # Solana CLI, devnet config, deploy + verifier keys
bash solana/scripts/upgrade-toolchain.sh   # Agave 4.x (SBPF v3 builds)
bash solana/scripts/build-native.sh        # cargo test, anchor build --arch v3, keys sync
bash solana/scripts/deploy-devnet.sh [TREASURY_ADDRESS]   # first deploy + config
bash solana/scripts/upgrade-devnet.sh      # later upgrades
```

The deploy script deploys the program, funds the verifier, creates the config account and writes
the `SOLANA_*` values into `.env`. Keypairs stay in `~/.config/solana` and are never committed.

## Stack

TanStack Start (React 19, Vite, Nitro) · Tailwind v4 · Better Auth (Google + magic link) ·
Drizzle + Postgres · `@mediapipe/tasks-vision` · Anchor 0.32 · `@solana/web3.js` · Phantom ·
Vitest + fast-check · Vercel

## Project layout

```
solana/programs/habit-stakes-escrow/  Anchor escrow program (+ Rust unit tests)
solana/scripts/                       WSL setup, build and devnet deploy scripts
src/lib/escrow/                       instruction/account codec, server verifier, Phantom client
src/lib/challenge/                    day windows, ledger math, state machine (unit + property tests)
src/lib/vision/                       MediaPipe engine, rep counter, exercises (unit tests)
src/lib/server/                       server functions: create, deposit, complete, dashboard
.kiro/specs/                          habit-stakes (product) and solana-escrow (payments) specs
.kiro/steering/                       architecture, testing, vision conventions
.kiro/hooks/                          tests that run on save
```

## License

MIT, see [LICENSE](./LICENSE).
