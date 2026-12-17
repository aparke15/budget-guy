import type { Supabase } from './supabase.ts'

/*
 * The parts of `budget.dashboard()` this test app shows. The full shape is in supabase/README.md.
 * The real app will read through the shared data layer instead (apps/budget/src/data, once it's
 * moved into a package).
 */

export interface DashboardAccount {
  id: string
  name: string
  type: 'checking' | 'savings' | 'cash' | 'credit'
  current_cents: number
  projected_cents: number
  low_cents: number
  low_date: string
  overdue_count: number
}

export interface ComingItem {
  date: string
  name: string
  account_id: string
  amount_cents: number
  pending: boolean
}

export interface Totals {
  cash_cents: number
  owed_cents: number
  net_cents: number
}

export interface Dashboard {
  today: string
  totals: { through: string; now: Totals; projected: Totals }
  accounts: DashboardAccount[]
  coming_up: { overdue: ComingItem[]; next: ComingItem[] }
}

export interface Ledger {
  id: string
  currency: string
  time_zone: string
}

type Issue = { code: string; message: string }

/** The person's ledger, made the first time, then its dashboard. */
export async function loadDashboard(client: Supabase): Promise<{ ledger: Ledger; dashboard: Dashboard }> {
  const { data: session } = await client.auth.getSession()
  const token = session.session?.access_token
  if (!token) throw new Error('not signed in')
  const db = client.rest.schema('budget')
  const auth = `Bearer ${token}`

  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const ensured = await db.rpc('ensure_ledger', { time_zone: timeZone }).setHeader('Authorization', auth)
  if (ensured.error) throw new Error(ensured.error.message)
  const answer = ensured.data as { ledger: Ledger } | { issues: Issue[] }
  if ('issues' in answer) throw new Error(answer.issues[0]?.message ?? 'no ledger')

  const read = await db.rpc('dashboard', { ledger_id: answer.ledger.id }).setHeader('Authorization', auth)
  if (read.error) throw new Error(read.error.message)
  if (!read.data) throw new Error('that budget is not yours')
  return { ledger: answer.ledger, dashboard: read.data as Dashboard }
}
