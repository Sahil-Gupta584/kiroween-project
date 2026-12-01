# StakeFit

Stake SOL on your daily workout. Do it on camera and claim the day back. Miss it and lose it.

You choose your exercises, a daily stake in SOL and how many days. The whole pot goes into a
**Solana escrow program**, not to us. Every day you finish your sets and reps in front of your
webcam, the day is recorded on-chain and you can **claim** that day's stake straight back to your
wallet. Miss your local midnight and that day's stake goes to the treasury.

Built for the Kiroween 2026 **Frankenstein** category: in-browser computer vision (MediaPipe pose
and hand tracking, from the [Kiro-InteractionKit](https://github.com/Harpita-P/Kiro-InteractionKit)
approach), a Solana smart contract and timezone-exact calendar deadlines, stitched into one app.

> **Devnet build.** Stakes use free devnet test SOL with no real value. The same program can be
> deployed to mainnet.

- **Program (devnet):** [`6yHA9JEt5Udwf8VH8hvSLUEkAf23pKP313m4uvtR8Btt`](https://explorer.solana.com/address/6yHA9JEt5Udwf8VH8hvSLUEkAf23pKP313m4uvtR8Btt?cluster=devnet)
- **How Kiro was used:** [KIRO.md](./KIRO.md)

## How the money works

| Step          | Who signs              | What the program does                                                           |
| ------------- | ---------------------- | ------------------------------------------------------------------------------- |
| Deposit       | your wallet + verifier | Moves `stake × days` from your wallet into a program-owned challenge account    |
| Complete day  | verifier (our server)  | Marks the day completed, only before its deadline                               |
| Claim         | your wallet            | Pays every completed, unclaimed day back to you                                 |
| Missed day    | anyone                 | After the deadline + 2 h grace, sends that day's stake to the treasury          |
| Close         | your wallet            | When every day is settled, closes the account and returns its rent deposit      |

**What you trust:** the program can't see your camera, so our server's verifier key decides which
days count as completed, after checking the workout. **What you don't have to trust:** the
program only ever pays a day's stake to you or to the treasury, each day settles once, and nothing
can be forfeited before its deadline. Anyone can check every step on Solana Explorer.

## Camera verification

MediaPipe runs in the browser, and no video is recorded or uploaded. Each exercise (squat, push-up,
leg raise, jumping jack, hand gesture) is a rep state machine with minimum rep duration, landmark
confidence thresholds and frame-continuity checks. The server then checks a signed session token,
the day's window in your timezone, the rep total and a plausible session length before it
records the day on-chain.

## Try it

1. Install [Phantom](https://phantom.com/download) and switch it to devnet (Settings → Developer
   settings → Testnet mode).
2. Get test SOL from [faucet.solana.com](https://faucet.solana.com).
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

```bash
bash solana/scripts/setup-devnet.sh     # Solana CLI, devnet config, deploy + verifier keys
bash solana/scripts/build.sh            # cargo test, anchor build, anchor keys sync
bash solana/scripts/deploy-devnet.sh [TREASURY_ADDRESS]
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
