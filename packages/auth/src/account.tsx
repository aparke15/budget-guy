import { Button, Field, Sheet } from '@kit/ui'
import { useState, type FormEvent } from 'react'
import { useSignedIn } from './signed-in.ts'
import { LOGIN_NAME } from './name.ts'

const CONFIRM_WORD = 'delete'

/**
 * Who is signed in, with signing out and deleting the account. For a settings screen inside an
 * `AuthGate`. Outside one there is nobody to show, and it renders nothing.
 */
export function Account() {
  const signedIn = useSignedIn()
  const [open, setOpen] = useState<'signOut' | 'delete'>()
  const [unsaved, setUnsaved] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()
  const [typed, setTyped] = useState('')
  if (!signedIn) return null
  const { auth, session } = signedIn
  // A sign-out that couldn't clear the device put this screen back afresh, with the reason.
  const shownProblem = problem ?? signedIn.problem

  const close = () => {
    setOpen(undefined)
    setProblem(undefined)
    setTyped('')
  }

  async function finish(work: ReturnType<typeof auth.signOut>) {
    setBusy(true)
    setProblem(undefined)
    const result = await work
    // On success the gate has already taken this screen away.
    if (result.ok) return
    setBusy(false)
    setProblem(result.message)
  }

  async function askToSignOut() {
    setBusy(true)
    setProblem(undefined)
    // Unknown counts as unsaved: better to ask than to lose something.
    const count = await auth.unsavedChanges().catch(() => null)
    if (count === 0) return finish(auth.signOut())
    setBusy(false)
    setUnsaved(count)
    setOpen('signOut')
  }

  const confirmDelete = (event: FormEvent) => {
    event.preventDefault()
    if (typed.trim().toLowerCase() === CONFIRM_WORD) void finish(auth.deleteAccount())
  }

  return (
    <section aria-labelledby="account-heading" className="flex flex-col gap-2">
      <h2 id="account-heading" className="text-sm font-semibold text-dim">
        {LOGIN_NAME}
      </h2>
      <p>
        signed in{session.email ? ' as ' : ''}
        {session.email && <span className="font-semibold break-all">{session.email}</span>}
      </p>
      {!open && shownProblem && (
        <p role="alert" className="text-sm text-bad">
          {shownProblem}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void askToSignOut()}>
          sign out
        </Button>
        <Button variant="danger" disabled={busy} onClick={() => setOpen('delete')}>
          delete {LOGIN_NAME}
        </Button>
      </div>

      {open === 'signOut' && (
        <Sheet title={unsaved === null ? 'sign out without checking?' : 'sign out and lose changes?'} onClose={close}>
          <div className="flex flex-col gap-4">
            <p className="text-dim">
              {unsaved === null
                ? "this device couldn't check whether everything you've entered has been saved."
                : `${unsaved === 1 ? "1 change hasn't" : `${unsaved} changes haven't`} been saved yet.`}{' '}
              signing out clears this device, so anything unsaved is lost. to keep it, stay signed in, go online and
              give it a moment.
            </p>
            {problem && (
              <p role="alert" className="text-sm text-bad">
                {problem}
              </p>
            )}
            <Button variant="danger" disabled={busy} onClick={() => void finish(auth.signOut())}>
              {unsaved === null
                ? 'sign out anyway'
                : `sign out and lose ${unsaved === 1 ? '1 change' : `${unsaved} changes`}`}
            </Button>
            <Button data-autofocus disabled={busy} onClick={close}>
              stay signed in
            </Button>
          </div>
        </Sheet>
      )}

      {open === 'delete' && (
        <Sheet title={`delete your ${LOGIN_NAME}?`} onClose={close}>
          <form onSubmit={confirmDelete} className="flex flex-col gap-4">
            <p className="text-dim">
              this deletes your {LOGIN_NAME} and everything kept under it, for good: everything in this app, and
              everything in any other app you sign in to the same way. it can't be undone, and there is no copy to bring
              back.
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
            <Button type="submit" variant="danger" disabled={busy || typed.trim().toLowerCase() !== CONFIRM_WORD}>
              delete everything
            </Button>
            <Button disabled={busy} onClick={close}>
              keep my {LOGIN_NAME}
            </Button>
          </form>
        </Sheet>
      )}
    </section>
  )
}
