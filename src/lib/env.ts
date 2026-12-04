// Server-only environment access. Never import this from a client module.
export const env = {
  APP_URL: process.env.APP_URL ?? 'http://localhost:3000',
  BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? '',
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID ?? '',
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET ?? '',
  RESEND_API_KEY: process.env.RESEND_API_KEY ?? '',
  RESEND_FROM: process.env.RESEND_FROM ?? '',
  SOLANA_CLUSTER: process.env.SOLANA_CLUSTER ?? 'devnet',
  SOLANA_RPC_URL: process.env.SOLANA_RPC_URL ?? 'https://api.devnet.solana.com',
  SOLANA_PROGRAM_ID: process.env.SOLANA_PROGRAM_ID ?? '',
  SOLANA_VERIFIER_SECRET_KEY: process.env.SOLANA_VERIFIER_SECRET_KEY ?? '',
  DATABASE_URL: process.env.DATABASE_URL ?? '',
  // Vercel sends it as `Authorization: Bearer <CRON_SECRET>` on every cron invocation.
  CRON_SECRET: process.env.CRON_SECRET ?? '',
  // Demo only: users without Google Health get labeled sample vitals (one sick day: today).
  HEALTH_SAMPLE_DATA: process.env.HEALTH_SAMPLE_DATA === 'true',
  // Meal calorie estimates (photo or text). Server-only.
  GEMINI_API_KEY: process.env.GEMINI_API_KEY ?? '',
  // Google renames Flash models often; override without a code change.
  GEMINI_MODEL: process.env.GEMINI_MODEL ?? 'gemini-3.8-flash',
}
