import { Button } from '@kit/ui'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { Amount } from '../amount.tsx'
import { byGroup } from '../categories/groups.ts'
import { useActuals, useCategories, useLedger, usePlan } from '../data/hooks.ts'
import { addMonths, formatMonth, monthOf, todayIn } from '../dates.ts'
import { Freshness, Late } from '../freshness.tsx'
import { formatCents } from '../money.ts'
import { Meter } from '../plan/meter.tsx'
import { describe, planRows, totals, type PlanRow } from '../plan/month.ts'
import { PlanSheet } from '../plan/plan-sheet.tsx'
import { NotFound } from './problems.tsx'
import { Empty, RowLink, Screen } from './screen.tsx'

/** A month's plan next to what happened. The address has the month, such as /plan/2026-12; without one it's this month. */
export function Plan() {
  const { month } = useParams()
  const today = todayIn(useLedger().time_zone)
  if (month !== undefined && !/^(19|2\d)\d\d-(0[1-9]|1[0-2])$/.test(month)) return <NotFound />
  const shown = month ? `${month}-01` : monthOf(today)
  return <OneMonth key={shown} month={shown} today={today} />
}

const pathTo = (month: string) => `/plan/${month.slice(0, 7)}`

function OneMonth({ month, today }: { month: string; today: string }) {
  const { currency } = useLedger()
  const categories = useCategories()
  const plan = usePlan(month)
  const actuals = useActuals(month)
  // For the form. Read here, so that it's there when that opens.
  const previous = addMonths(month, -1)
  const planBefore = usePlan(previous).data
  const actualsBefore = useActuals(previous).data
  const [open, setOpen] = useState<{ categoryId?: string } | null>(null)

  const rows = categories.data && plan.data && actuals.data && planRows(categories.data, plan.data, actuals.data.cents)
  const before = planRows(categories.data ?? [], planBefore ?? new Map(), actualsBefore?.cents ?? new Map())
  const isPast = month < monthOf(today)

  const row = (item: PlanRow) => {
    const { progress, rest, isOver } = describe(item, currency, isPast)
    return (
      <li key={item.category.id}>
        <button type="button" onClick={() => setOpen({ categoryId: item.category.id })} className="flex min-h-16 w-full flex-col justify-center gap-1 px-4 py-2 text-left active:bg-pressed">
          <span className="flex w-full flex-wrap items-baseline justify-between gap-x-3">
            <span className="min-w-0 font-semibold break-words">{item.category.name}</span>
            {rest && <span className={isOver ? 'font-semibold text-negative' : 'text-dim'}>{rest}</span>}
          </span>
          {item.planned > 0 && <Meter planned={item.planned} actual={item.actual} isOver={isOver} />}
          <span className="text-sm text-dim">{progress}</span>
          {plan.data?.get(item.category.id)?.waiting && <Late>not sent yet</Late>}
        </button>
      </li>
    )
  }

  return (
    <Screen
      title="plan"
      action={
        rows &&
        rows.length > 0 && (
          <Button size="sm" onClick={() => setOpen({})}>
            edit plan
          </Button>
        )
      }
    >
      <Months month={month} today={today} />
      <Freshness reads={[categories, plan, actuals]} />
      {rows && rows.length > 0 && <Summary rows={rows} outdated={actuals.data?.outdated ?? false} />}
      {rows?.length === 0 && (
        <>
          <Empty>add what you spend on and where your money comes from. then you can plan an amount for each.</Empty>
          <RowLink to="/more/categories">categories</RowLink>
        </>
      )}
      {(['expense', 'income'] as const).map((kind) => {
        const some = rows?.filter((item) => item.category.kind === kind) ?? []
        if (some.length === 0) return null
        return (
          <section key={kind} aria-label={kind === 'expense' ? 'expenses' : 'income'} className="flex flex-col gap-3">
            <h3 className="text-lg font-bold">{kind === 'expense' ? 'expenses' : 'income'}</h3>
            {byGroup(some, (item) => item.category.group_name).map(([group, items]) => (
              <div key={group ?? ''} className="flex flex-col gap-1">
                {group && <h4 className="text-sm font-semibold text-dim">{group}</h4>}
                <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-panel">{items.map(row)}</ul>
              </div>
            ))}
          </section>
        )
      })}
      {open && rows && plan.data && (
        <PlanSheet month={month} rows={rows} plan={plan.data} previous={{ month: previous, rows: before }} focusOn={open.categoryId} onClose={() => setOpen(null)} />
      )}
    </Screen>
  )
}

/** Which month it is, with the ones on either side. */
function Months({ month, today }: { month: string; today: string }) {
  const isNow = month === monthOf(today)
  const step = (months: number, arrow: string) => {
    const other = addMonths(month, months)
    return (
      // Replaces the address, so that going back leaves the plan rather than walking through months.
      <Link replace to={pathTo(other)} aria-label={formatMonth(other, today)} className="flex size-11 shrink-0 items-center justify-center rounded-full text-3xl text-dim active:bg-raised">
        <span aria-hidden="true">{arrow}</span>
      </Link>
    )
  }
  return (
    <nav aria-label="month" className="-mx-2 -mt-2 flex items-center justify-between">
      {step(-1, '‹')}
      <div className="text-center">
        <h2 className="text-lg font-bold">{formatMonth(month, today)}</h2>
        {!isNow && (
          <Link replace to="/plan" className="-my-2 flex min-h-11 items-center justify-center px-3 text-sm text-dim underline">
            back to this month
          </Link>
        )}
      </div>
      {step(1, '›')}
    </nav>
  )
}

function Summary({ rows, outdated }: { rows: PlanRow[]; outdated: boolean }) {
  const { currency } = useLedger()
  const { spent, toSpend, earned, toEarn, left } = totals(rows)
  const figure = (name: string, cents: number, planned: number) => (
    <div className="flex-1">
      <dt className="text-sm text-dim">{name}</dt>
      <dd>
        <Amount cents={cents} className="text-2xl font-bold" />
        {planned > 0 && <span className="block text-sm text-dim">of {formatCents(planned, currency)}</span>}
      </dd>
    </div>
  )
  return (
    <div className="rounded-2xl border border-line bg-panel p-4">
      <dl className="flex flex-wrap gap-x-4 gap-y-2">
        {figure('spent', spent, toSpend)}
        {figure('earned', earned, toEarn)}
        {toSpend > 0 && (
          <>
            <div className="basis-full border-t border-line" />
            <div className="flex-1">
              <dt className="text-sm text-dim">left to plan</dt>
              <dd>
                <Amount cents={left} className="text-lg font-semibold" />
              </dd>
            </div>
          </>
        )}
      </dl>
      {outdated && <Late>missing your latest changes</Late>}
    </div>
  )
}
