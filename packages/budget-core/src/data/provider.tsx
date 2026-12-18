import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { openBudget, type Budget } from './budget.ts'
import type { Platform } from './device.ts'
import { BudgetContext, ledgerQuery } from './hooks.ts'
import { Trouble, type Server } from './server.ts'

/**
 * Why the budget isn't showing.
 * - failed: the device isn't letting the app keep anything.
 * - cleared: someone signed out, or it was updated, somewhere else that shares what's kept here.
 * - offline, unreachable: a device that hasn't opened this budget before can't get it. `retry` asks again.
 */
export type Stopped = { why: 'failed' } | { why: 'cleared' } | { why: 'offline' | 'unreachable'; retry: () => void }

type State = { opened?: Budget; failed?: boolean; cleared?: boolean }

/**
 * Opens the person's budget on this device and gives it to everything inside. Pass the same `server`
 * and `platform` on every render, and a new server for another person. `stopped` draws what there is
 * to say when the budget can't show.
 */
export function BudgetProvider({
  userId,
  server,
  platform,
  stopped,
  children,
}: {
  userId: string
  server: Server
  platform: Platform
  stopped: (stopped: Stopped) => ReactNode
  children: ReactNode
}) {
  const [state, setState] = useState<State>({})
  // Goes up to open the budget again, with nothing of it on the device.
  const [round, setRound] = useState(0)

  useEffect(() => {
    let gone = false
    let opened: Budget | undefined
    openBudget({ userId, server, platform, onCleared: () => !gone && setState({ cleared: true }) }).then(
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
  }, [userId, server, platform, round])

  const { opened } = state
  const startOver = useCallback(async () => {
    // Closed first, so that nothing on its way is written back.
    opened?.close()
    setState({})
    try {
      await platform.storage.clear(userId)
      setRound((n) => n + 1)
    } catch {
      setState({ failed: true })
    }
  }, [opened, userId, platform])

  if (state.failed) return stopped({ why: 'failed' })
  // Signing out somewhere else also ends the session here, so this shows for a moment at most. It
  // stays after an update in another tab, where reloading is what's needed.
  if (state.cleared) return stopped({ why: 'cleared' })
  return opened ? (
    <WithLedger budget={opened} startOver={startOver} stopped={stopped}>
      {children}
    </WithLedger>
  ) : null
}

function WithLedger({
  budget,
  startOver,
  stopped,
  children,
}: {
  budget: Budget
  startOver: () => Promise<void>
  stopped: (stopped: Stopped) => ReactNode
  children: ReactNode
}) {
  const { data: ledger, isError, isPaused, refetch } = useQuery(ledgerQuery(budget), budget.queries)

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
  if (isError || isPaused) return stopped({ why: isPaused || !budget.isOnline() ? 'offline' : 'unreachable', retry: () => void refetch() })
  return null
}
