const USDC_UNITS_PER_DOLLAR = 1_000_000
const usdFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
})

export function formatUSD(dollars: number): string {
  return usdFormatter.format(Number.isFinite(dollars) ? dollars : 0)
}

// USDC base units (6 decimals) as dollars, e.g. 5_000_000 → "$5".
export function formatUSDC(units: number): string {
  return formatUSD(Number.isFinite(units) ? units / USDC_UNITS_PER_DOLLAR : 0)
}

export function shortAddress(address: string): string {
  return address.length > 10 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address
}

export function formatClock(seconds: number): string {
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  const minutes = Math.floor(safeSeconds / 60)
  const remainder = safeSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
}

export function formatDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', { month: 'short', day: '2-digit' }).format(
      new Date(iso),
    )
  } catch {
    return '-'
  }
}

export function formatDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      day: '2-digit',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(iso))
  } catch {
    return 'Unknown time'
  }
}

export function formatPrescription(sets: number, reps: number): string {
  return `${sets} × ${reps}`
}
