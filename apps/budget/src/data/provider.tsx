import { Button } from '@kit/ui'
import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { openBudget, type Budget } from './budget.ts'
import { clearPerson } from './device.ts'
import { BudgetContext, ledgerQuery } from './hooks.ts'
import { Trouble, type Server } from './server.ts'

type State = { opened?: Budget; failed?: boolean; cleared?: boolean }

/**
 * Opens the person's budget on this device and gives it to everything inside. Pass the same `server`
 * on every render, and a new one for another person.
 */
export function BudgetProvider({ userId, server, children }: { userId: string; server: Server; children: ReactNode }) {
  const [state, setState] = useState<State>({})
  // Goes up to open the budget again, with nothing of it on the device.
  const [round, setRound] = useState(0)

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
  }, [userId, server, round])

  const { opened } = state
  const startOver = useCallback(async () => {
    // Closed first, so that nothing on its way is written back.
    opened?.close()
    setState({})
    try {
      await clearPerson(userId)
      setRound((n) => n + 1)
    } catch {
      setState({ failed: true })
    }
  }, [opened, userId])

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
  return opened ? (
    <WithLedger budget={opened} startOver={startOver}>
      {children}
    </WithLedger>
  ) : null
}

function WithLedger({ budget, startOver, children }: { budget: Budget; startOver: () => Promise<void>; children: ReactNode }) {
  const { data: ledger, isError, isPaused, refetch } = useQuery(ledgerQuery(budget.server), budget.queries)

  // The one this device has a copy of. Another one means that it was deleted, on another device, and
  // what's here goes too: the copy, and any change to it that was still waiting to be sent.
  const [openedId, setOpenedId] = useState(ledger?.id)
  if (ledger && !openedId) setOpenedId(ledger.id)
  const isGone = ledger !== undefined && openedId !== undefined && ledger.id !== openedId
  useEffect(() => {
    if (isGone) void startOver()
  }, [isGone, startOver])

  const deleteBudget = useCallback(
    async (commandId: string) => {
      const answer = await budget.server.command('delete_budget_data', { command_id: commandId })
      if ('issues' in answer) throw new Trouble('broken', answer.issues[0]?.message ?? 'it was refused')
      await startOver()
    },
    [budget, startOver],
  )
  const context = useMemo(() => ledger && { budget, ledger, deleteBudget }, [budget, ledger, deleteBudget])

  if (isGone) return null
  if (context) return <BudgetContext value={context}>{children}</BudgetContext>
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
