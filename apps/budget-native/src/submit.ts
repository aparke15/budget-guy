import type { Outcome } from '@kit/budget-core/data/outbox'
import type { Issue } from '@kit/budget-core/data/rows'
import { dismissToast, pinToast, showToast } from '@kit/ui-native'
import { useEffect, useRef, useState } from 'react'

/*
 * The same as the web app's (apps/budget/src/submit.ts), with the phone's toasts.
 */

/**
 * Sends what a form holds, and keeps what was wrong with it. `onSaved` runs once the change is safe:
 * the server has it, or this phone does and will send it.
 */
export function useSubmit(onSaved: (outcome: Outcome) => void) {
  const [busy, setBusy] = useState(false)
  const [issues, setIssues] = useState<Issue[]>([])
  const open = useRef(false)
  useEffect(() => {
    open.current = true
    return () => void (open.current = false)
  }, [])

  function refuse(found: Issue[]) {
    if (open.current) return setIssues(found)
    // The form was closed before the answer came, and nothing else has what was in it.
    pinToast(`that wasn't saved. ${found.map((issue) => issue.message).join(' ')}`, { label: 'ok', run: dismissToast })
  }

  async function submit(send: () => Promise<Outcome>) {
    if (busy) return
    setBusy(true)
    setIssues([])
    try {
      const outcome = await send()
      if (outcome.status === 'refused') return refuse(outcome.issues)
      if (outcome.status === 'held') showToast("that's on hold, because an earlier change to the same thing couldn't be saved.")
      onSaved(outcome)
    } catch {
      refuse([{ code: 'device', message: "this phone couldn't keep the change. it may be out of space." }])
    } finally {
      setBusy(false)
    }
  }

  return { submit, busy, issues }
}

/** For a toast's undo. Undoing is a change like any other, and can be refused: the toast says so when this throws. */
export const undoing = (send: () => Promise<Outcome>) => async (): Promise<void> => {
  const outcome = await send()
  if (outcome.status === 'refused') throw new Error(outcome.issues[0]?.message)
}

/** What's wrong with one field, to go with it. The path is where the issue points. */
export const issueAt = (issues: Issue[], ...path: (string | number)[]): string | undefined =>
  issues.find((issue) => issue.path?.join() === path.join())?.message
