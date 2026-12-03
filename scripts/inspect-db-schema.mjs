// Read-only: lists the tables, enums, challenge columns, drizzle migration history and any
// lock waits in the app's schema.
// Usage: node --env-file=.env scripts/inspect-db-schema.mjs
import pg from 'pg'

const url = new URL(process.env.DATABASE_URL)
const schema = url.searchParams.get('schema') || 'public'
url.searchParams.delete('schema')
const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname)
const client = new pg.Client({
  connectionString: url.toString(),
  connectionTimeoutMillis: 15_000,
  statement_timeout: 15_000,
  ...(isLocal ? {} : { ssl: { rejectUnauthorized: false } }),
})

const historyTable = `__drizzle_migrations_${schema}`

await client.connect()
try {
  const tables = await client.query(
    `select table_name from information_schema.tables where table_schema = $1 order by 1`,
    [schema],
  )
  const enums = await client.query(
    `select t.typname from pg_type t join pg_namespace n on n.oid = t.typnamespace
     where n.nspname = $1 and t.typtype = 'e' order by 1`,
    [schema],
  )
  const columns = await client.query(
    `select column_name from information_schema.columns
     where table_schema = $1 and table_name = 'challenge' order by ordinal_position`,
    [schema],
  )
  console.log(`schema: ${schema} on ${url.hostname}`)
  console.log(`tables (${tables.rowCount}): ${tables.rows.map((r) => r.table_name).join(', ') || 'none'}`)
  console.log(`enums (${enums.rowCount}): ${enums.rows.map((r) => r.typname).join(', ') || 'none'}`)
  console.log(`challenge columns: ${columns.rows.map((r) => r.column_name).join(', ') || 'none'}`)

  const history = await client.query(
    `select 1 from information_schema.tables where table_schema = 'drizzle' and table_name = $1`,
    [historyTable],
  )
  if (history.rowCount) {
    const applied = await client.query(
      `select hash, created_at from drizzle."${historyTable}" order by id`,
    )
    console.log(`applied migrations (${historyTable}): ${applied.rowCount}`)
    for (const row of applied.rows) console.log(`  ${row.hash.slice(0, 12)} ${row.created_at}`)
  } else {
    console.log(`applied migrations: no ${historyTable} table`)
  }

  const waiting = await client.query(
    `select pid, state, wait_event_type, left(query, 80) as query from pg_stat_activity
     where datname = current_database() and wait_event_type = 'Lock'`,
  )
  console.log(`sessions waiting on locks: ${waiting.rowCount}`)
  for (const row of waiting.rows) console.log(`  ${row.pid} ${row.state} ${row.query}`)
} finally {
  await client.end()
}
