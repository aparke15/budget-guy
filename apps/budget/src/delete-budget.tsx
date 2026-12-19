import { Button, Field, Sheet, showToast } from '@kit/ui'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { useDeleteBudget } from '@kit/budget-core/data/hooks'
import { newId } from '@kit/budget-core/data/ids'
import { Trouble } from '@kit/budget-core/data/server'

const CONFIRM_WORD = 'delete'

// No answer isn't a no: the server may have deleted it and the answer got lost on the way back.
const WHY_NOT = {
  unreachable: "your budget may not be deleted. the server didn't answer, so this device can't tell. try again once there's a connection: trying again is safe.",
  'signed-out': 'sign in again first.',
  broken: "that didn't work. try again.",
}

/** Starts over with an empty budget, and keeps the login. */
export function DeleteBudget() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="danger" className="self-start" onClick={() => setOpen(true)}>
        delete budget
      </Button>
      {open && <DeleteSheet onClose={() => setOpen(false)} />}
    </>
  )
}

function DeleteSheet({ onClose }: { onClose: () => void }) {
  const deleteBudget = useDeleteBudget()
  const navigate = useNavigate()
  // One id for every try: when only the answer was lost, trying again can't delete what came after.
  const [commandId] = useState(newId)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()
  const isSure = typed.trim().toLowerCase() === CONFIRM_WORD

  async function confirm(event: FormEvent) {
    event.preventDefault()
    if (!isSure || busy) return
    setBusy(true)
    setProblem(undefined)
    try {
      await deleteBudget(commandId)
    } catch (error) {
      setBusy(false)
      return setProblem(WHY_NOT[error instanceof Trouble ? error.kind : 'broken'])
    }
    await navigate('/')
    showToast('your budget is deleted. this is a new one.')
  }

  return (
    <Sheet title="delete your budget?" onClose={onClose}>
      <form onSubmit={(event) => void confirm(event)} className="flex flex-col gap-4">
        <p className="text-dim">
          this deletes your accounts, categories, transactions, plans and recurring transactions, for good, on every
          device. you stay signed in, with an empty budget.
        </p>
        <Field label={`type ${CONFIRM_WORD} to go ahead`} error={problem}>
          {(control) => (
            <input
              {...control}
              data-autofocus
              type="text"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
          )}
        </Field>
        <Button type="submit" variant="danger" disabled={busy || !isSure}>
          delete my budget
        </Button>
        <Button disabled={busy} onClick={onClose}>
          keep my budget
        </Button>
      </form>
    </Sheet>
  )
}
