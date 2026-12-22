import type { Supabase } from './supabase.ts'
import { BAD_EMAIL } from './email.ts'
import { explain, failed, ok, type Result } from './messages.ts'
import { ownerMark, storedSession, type KeyValueStore, type Session } from './session-store.ts'

/** What the app keeps on this device for the person signed in. */
export interface DeviceData {
  /** Changes that haven't reached the server yet. */
  unsavedChanges(): Promise<number>
  /** Removes everything the app keeps for this person on this device. */
  clear(): Promise<void>
}

/** Someone the server signed out while this device still held changes of theirs. */
export interface Held {
  email: string | undefined
  /** How many changes are waiting, or `null` when the device couldn't count them: there may be some. */
  count: number | null
}

export type AuthState =
  /** Not known yet, or the device is being cleared for someone new. */
  | { status: 'loading' }
  | { status: 'signedOut'; notice?: string; held?: Held }
  /** `problem` is why they are still here after asking to sign out. */
  | { status: 'signedIn'; session: Session; problem?: string }
  /** Signing out: the device is being cleared. */
  | { status: 'leaving' }

export interface Auth {
  getState(): AuthState
  subscribe(listener: () => void): () => void
  /**
   * Starts following who is signed in, with what to clear when they leave. Call it once, before the
   * first render. Returns a function that stops it.
   */
  start(deviceData: DeviceData): () => void

  /** Emails a code. `captchaToken` is Turnstile's, when the project asks for one. */
  sendCode(email: string, captchaToken?: string): Promise<Result>
  /** Signs in with the code from the email. */
  verifyCode(email: string, code: string): Promise<Result>
  /** Signs in with the ID token from Google's button. `rawNonce` is the nonce before hashing. */
  signInWithGoogleToken(idToken: string, rawNonce: string): Promise<Result>
  /** Leaves for Google's own sign-in page, which comes back here. */
  signInWithGoogleRedirect(): Promise<Result>

  /** How many changes signing out now would lose. */
  unsavedChanges(): Promise<number>
  /** Clears the device, then signs out of it. Other devices stay signed in. */
  signOut(): Promise<Result>
  /** Deletes the login and everything every app keeps for it, then clears the device. */
  deleteAccount(): Promise<Result>
  /** Gives up the changes held for someone the server signed out. */
  discardHeld(): Promise<Result>
}

export interface AuthOptions {
  client: Supabase
  /** The storage the client keeps its session in, and the key it uses. */
  store: KeyValueStore
  sessionKey: string
  /** Something to say on the sign-in screen at once, such as why a sign-in link failed. */
  notice?: string
  /** Where a sign-in link or Google's page comes back to. Without one, the project's own setting says. */
  redirectTo?: string | undefined
  /** Leaves for an address: Google's sign-in page. Without it, nobody can sign in that way. */
  navigate?: ((url: string) => void) | undefined
  /** Starts the app again, dropping everything in memory. */
  reload: () => void
  /**
   * Runs a step while nothing else that shares the store runs one: another tab, in a browser, where
   * two working out whose data is here would clear what the other had just fetched. Where nothing
   * shares it, leave this out.
   */
  alone?: (<T>(name: string, step: () => Promise<T>) => Promise<T>) | undefined
  /**
   * Calls `look` whenever the stored session may have changed without the client saying so: the app
   * came back to the front, or something else wrote to the store. Returns a function that stops it.
   */
  watch?: ((look: () => void) => () => void) | undefined
  /**
   * Takes a sign-in code that the client couldn't use out of wherever it arrived, and says whether
   * there was one. Only where a sign-in link can open the app.
   */
  takeUnusedCode?: (() => boolean) | undefined
}

const CLEAR_FAILED = "couldn't clear this device, so you're still signed in. try again."
const NOT_STARTED = 'auth.start() has to be called first'
const WRONG_BROWSER =
  "that sign-in link only works in the browser that asked for it, and only once. type the code from the email instead."

/*
 * Who is signed in, and whose data is on the device.
 *
 * The session in storage is the only thing that says who is signed in. supabase-js's events say
 * when to look again and nothing more: on an offline start with an expired token, it reports
 * nobody while the session is still there.
 *
 * The app renders for a person only when the owner mark names them, and the mark changes only
 * after the device has been cleared. So whatever went wrong before, such as a sign-out that was
 * cut short or another tab still writing, one person never opens the app onto another's data.
 */
export function createAuth({
  client,
  store,
  sessionKey,
  notice: firstNotice,
  redirectTo,
  navigate,
  reload,
  alone = (_name, step) => step(),
  watch = () => () => undefined,
  takeUnusedCode = () => false,
}: AuthOptions): Auth {
  const mark = ownerMark(store, `${sessionKey}-device-owner`)
  const stored = () => storedSession(store, sessionKey)
  const listeners = new Set<() => void>()
  let deviceData: DeviceData | undefined
  let notice = firstNotice

  // Known at once, with no request: a signed-in device opens straight into the app, offline too.
  const first = stored()
  const firstOwner = mark.get()
  let state: AuthState =
    first && firstOwner?.userId === first.userId && !firstOwner.isDeleted ? { status: 'signedIn', session: first } : { status: 'loading' }

  const set = (next: AuthState) => {
    state = next
    listeners.forEach((l) => l())
  }
  const signedOut = (held?: Held) => set({ status: 'signedOut', ...(notice ? { notice } : {}), ...(held ? { held } : {}) })

  const data = () => {
    if (!deviceData) throw new Error(NOT_STARTED)
    return deviceData
  }

  // One step at a time here, and one at a time among whatever else shares the store.
  let last: Promise<unknown> = Promise.resolve()
  function run<T>(step: () => Promise<T>): Promise<T> {
    const next = last.then(() => alone(`${sessionKey}-device`, step))
    last = next.catch(() => undefined)
    return next
  }

  /** Takes the app off the page and loads the page afresh, which empties its memory. */
  const startAgain = () => {
    set({ status: 'loading' })
    reload()
  }

  async function enter(session: Session) {
    if (state.status === 'signedIn' && state.session.userId !== session.userId) {
      // Another tab signed someone else in. Nothing of the last person may stay in memory.
      return startAgain()
    }
    if (mark.get()?.userId !== session.userId) {
      if (state.status !== 'loading') set({ status: 'loading' })
      await data().clear()
    }
    mark.set(session)
    notice = undefined
    if (state.status === 'signedIn' && state.session.email === session.email) return
    set({ status: 'signedIn', session })
  }

  async function left() {
    const owner = mark.get()
    if (owner?.isDeleted) {
      // Their login is deleted and the device couldn't be cleared then. Nobody can come back for
      // what's left, so it isn't held for them: clearing it is tried again on every look.
      try {
        await data().clear()
        mark.remove()
      } catch {
        // Next time.
      }
    }
    if (!owner || owner.isDeleted) {
      // Nobody's data is here: a new device, or another tab signed out and cleared it.
      if (state.status === 'signedIn') return startAgain()
      return signedOut()
    }
    // The server ended the session, or it ran out. Changes that never reached the server stay,
    // for the same person to sign back in to. Nothing else does.
    // Not knowing isn't the same as none: then there may be some, and the sign-in screen says so
    // before anyone else signs in and clears them.
    const count = await data()
      .unsavedChanges()
      .catch(() => null)
    if (count !== 0) {
      notice = undefined
      return signedOut({ email: owner.email, count })
    }
    try {
      await data().clear()
      mark.remove()
    } catch {
      // It couldn't be cleared. It's still marked as theirs, so it's cleared before anyone else gets in.
    }
    notice ??= 'you were signed out. sign in again to carry on.'
    signedOut()
  }

  /** Brings the state in line with the session in storage. */
  const look = () =>
    run(async () => {
      const session = stored()
      const owner = mark.get()
      // The app closed after deleting a login and before its session went. It isn't a way back in.
      const isDeleted = owner?.isDeleted && owner.userId === session?.userId
      if (isDeleted) await forget()
      await (session && !isDeleted ? enter(session) : left())
    }).catch(() => {
      // Clearing failed. The app stays closed, as it must until the device is known to be clean.
      if (state.status !== 'loading') return
      notice = "couldn't get this device ready. reload to try again."
      signedOut()
    })

  const attempt = async (
    fallback: string,
    step: () => Promise<{ error: unknown }>,
    here?: Record<string, string>,
  ): Promise<Result> => {
    try {
      const { error } = await step()
      return error ? failed(explain(error, fallback, here)) : ok
    } catch (error) {
      return failed(explain(error, fallback, here))
    }
  }

  /** Signs out of this device only. It works offline: the session goes before anything is sent. */
  async function forget() {
    await client.auth.signOut({ scope: 'local' }).catch(() => undefined)
    // supabase-js always removes it. If it ever didn't, signing out still has to mean signed out.
    if (stored()) store.removeItem(sessionKey)
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    start(device) {
      deviceData = device
      // The callback only asks for another look. supabase-js mustn't be called from inside it.
      const { data: sub } = client.auth.onAuthStateChange(() => void look())
      const stopWatching = watch(() => void look())

      void client.auth.initialize().then(({ error }) => {
        // A sign-in code still in the address is one the client couldn't use.
        if (!takeUnusedCode() || stored()) return
        notice = explain(error, WRONG_BROWSER)
        void look()
      })
      return () => {
        sub.subscription.unsubscribe()
        stopWatching()
      }
    },

    sendCode: (email, captchaToken) =>
      attempt(
        "couldn't send the code. try again.",
        () =>
          client.auth.signInWithOtp({
            email: email.trim(),
            options: { shouldCreateUser: true, ...(redirectTo ? { emailRedirectTo: redirectTo } : {}), ...(captchaToken ? { captchaToken } : {}) },
          }),
        { validation_failed: BAD_EMAIL, email_address_invalid: BAD_EMAIL },
      ),

    verifyCode: (email, code) =>
      attempt("that code didn't work. check it, or ask for a new one.", () =>
        client.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' }),
      ),

    signInWithGoogleToken: (idToken, rawNonce) =>
      attempt("google sign-in didn't work. try again.", () =>
        client.auth.signInWithIdToken({ provider: 'google', token: idToken, nonce: rawNonce }),
      ),

    signInWithGoogleRedirect: () =>
      attempt("couldn't open google's sign-in page. try again.", async () => {
        if (!navigate) return { error: new Error('there is nowhere to open a sign-in page from.') }
        const { data: oauth, error } = await client.auth.signInWithOAuth({
          provider: 'google',
          options: { ...(redirectTo ? { redirectTo } : {}), skipBrowserRedirect: true },
        })
        if (oauth?.url) navigate(oauth.url)
        return { error }
      }),

    unsavedChanges: () => data().unsavedChanges(),

    signOut: () =>
      run(async () => {
        if (state.status !== 'signedIn') return ok
        const before = state
        set({ status: 'leaving' })
        try {
          await data().clear()
        } catch {
          // The app was taken off the page for this, so the reason has to come back with it.
          set({ ...before, problem: CLEAR_FAILED })
          return failed(CLEAR_FAILED)
        }
        mark.remove()
        await forget()
        notice = undefined
        signedOut()
        return ok
      }),

    deleteAccount: () =>
      run(async () => {
        if (state.status !== 'signedIn') return failed('sign in first.')
        const { userId } = state.session
        const deleted = await attempt("couldn't delete your account. check your connection and try again.", async () => {
          const { data, error } = await client.auth.getSession()
          // Another tab may have signed someone else in, and it mustn't be their account that goes.
          if (data.session?.user.id !== userId) return { error: error ?? new Error('this person is not signed in.') }
          return client.rest.rpc('delete_account').setHeader('Authorization', `Bearer ${data.session.access_token}`)
        })
        if (!deleted.ok) return deleted
        set({ status: 'leaving' })
        // The account is gone whatever happens here. What can't be cleared now is marked, so it's
        // cleared later, and before anyone else gets in.
        try {
          await data().clear()
          mark.remove()
        } catch {
          mark.set({ userId, email: undefined, isDeleted: true })
        }
        await forget()
        notice = 'your account and everything in it has been deleted.'
        signedOut()
        return ok
      }),

    discardHeld: () =>
      run(async () => {
        if (state.status !== 'signedOut' || !state.held) return ok
        try {
          await data().clear()
        } catch {
          return failed("couldn't clear this device. try again.")
        }
        mark.remove()
        signedOut()
        return ok
      }),
  }
}
