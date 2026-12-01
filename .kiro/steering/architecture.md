---
inclusion: auto
name: architecture
description: App architecture for Habit-Stakes — client/server split, where vision, Solana escrow, and auth logic live
---

# Architecture

Habit-Stakes is a TanStack Start (React 19 + Vite + Nitro) app deployed to Vercel serverless, with
Postgres via Drizzle and a Solana program (`solana/`) that holds the stakes.

Three trust domains:

- **Client (`src/lib/vision`, routes, components, `src/lib/escrow/phantom.ts`):** camera capture,
  MediaPipe rep counting, UI, and Phantom signing. The client only _proposes_ a completion.
- **Server (`src/lib/server`, `src/lib/escrow/escrow.server.ts`, `src/lib/auth`):** Better Auth,
  day-window math, workout validation, and the **verifier** key that records completed days
  on-chain. The verifier secret never leaves the server.
- **Program (`solana/programs/habit-stakes-escrow`):** holds each challenge's SOL, pays completed
  days to the user on `claim`, sends lapsed days to the treasury on `forfeit_day`.

The chain is the source of truth for money. Amounts are lamports everywhere in code.

Key flows:

- Setup → `createChallenge` builds the deposit transaction → Phantom signs → `submitDeposit` adds
  the verifier signature, submits, and activates the challenge.
- Daily → `completeDay` validates the window and reps, then `record_completion` on-chain, then the
  database.
- Dashboard → reads the escrow account, sweeps lapsed days with `forfeit_day`; the user claims and
  closes from Phantom. There is no cron.

Instruction and account encoding is hand-written in `src/lib/escrow/codec.ts` (no IDL dependency).
If you change the program's accounts, instructions, or error order, update the codec and its
tests in the same change.
