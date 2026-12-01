// Read-only: lists the tables, enums and drizzle migration history in the app's schema.
// Usage: node --env-file=.env scripts/inspect-db-schema.mjs
import pg from 'pg'

const url = new URL(process.env.DATABASE_URL)
const schema = url.searchParams.get('schema') || 'public'
url.searchParams.delete('schema')
const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname)
const client = new pg.Client({
  connectionString: url.toString(),
  ...(isLocal ? {} : { ssl: { rejectUnauthorized: false } }),
})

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
  const history = await client.query(
    `select table_name from information_schema.tables
     where table_schema = 'drizzle' and table_name like '__drizzle_migrations%' order by 1`,
  )
  console.log(`schema: ${schema} on ${url.hostname}`)
  console.log(`tables (${tables.rowCount}): ${tables.rows.map((r) => r.table_name).join(', ') || 'none'}`)
  console.log(`enums (${enums.rowCount}): ${enums.rows.map((r) => r.typname).join(', ') || 'none'}`)
  console.log(`drizzle history tables: ${history.rows.map((r) => r.table_name).join(', ') || 'none'}`)
  if (tables.rows.some((r) => r.table_name === 'challenge')) {
    const rows = await client.query(`select count(*)::int as n from "${schema}".challenge`)
    console.log(`challenge rows: ${rows.rows[0].n}`)
  }
} finally {
  await client.end()
}
