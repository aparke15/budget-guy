import { Button } from '@kit/ui'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState, type ReactNode } from 'react'
import { openBudget, type Budget } from './budget.ts'
import { BudgetContext, ledgerQuery } from './hooks.ts'
import type { Server } from './server.ts'

type State = { opened?: Budget; failed?: boolean; cleared?: boolean }

/**
 * Opens the person's budget on this device and gives it to everything inside. Pass the same `server`
 * on every render, and a new one for another person.
 */
export function BudgetProvider({ userId, server, children }: { userId: string; server: Server; children: ReactNode }) {
  const [state, setState] = useState<State>({})

  useEffect(() => {
    let gone = false
    let opened: Budget | undefined
    openBudget({ userId, server, onCleared: () => !gone && setState({ cleared: true }) }).then(
      (budget) => {
        if (gone) return budget.close()
        opened = budget
        setState({ opened })
      },
      () => !gone && setState({ failed: true }),
    )
    return () => {
      gone = true
      opened?.close()
      setState({})
    }
  }, [userId, server])

  if (state.failed) {
    return (
      <Notice title="your budget couldn't be opened">
        this browser isn't letting the app keep anything on this device. a private window can cause that, and so can a full disk.
      </Notice>
    )
  }
  // Signing out somewhere else also ends the session here, so this shows for a moment at most. It
  // stays after an update in another tab, where reloading is what's needed.
  if (state.cleared) return <Notice title="this tab is out of date">reload to carry on.</Notice>
  return state.opened ? <WithLedger budget={state.opened}>{children}</WithLedger> : null
}

function WithLedger({ budget, children }: { budget: Budget; children: ReactNode }) {
  const { data: ledger, isError, isPaused, refetch } = useQuery(ledgerQuery(budget.server), budget.queries)
  if (ledger) return <BudgetContext value={{ budget, ledger }}>{children}</BudgetContext>
  // Only ever on a device that hasn't opened this budget before.
  if (isError || isPaused) {
    const offline = isPaused || !navigator.onLine
    return (
      <Notice title={offline ? "you're offline" : "your budget can't be reached"} retry={() => void refetch()}>
        {offline ? '' : "the server isn't answering the way it should. "}the first time on a device, the app needs a connection to get
        your budget. after that it opens without one.
      </Notice>
    )
  }
  return null
}

function Notice({ title, retry = () => location.reload(), children }: { title: string; retry?: () => void; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-bold">{title}</h1>
      <p className="text-dim">{children}</p>
      <Button variant="primary" onClick={retry}>
        try again
      </Button>
    </main>
  )
}
