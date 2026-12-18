import { useSyncExternalStore, type ReactNode } from 'react'
import type { Auth } from '@kit/auth-core'
import { SignedInContext } from './signed-in.ts'
import { SignInScreen, type SignInOptions } from './sign-in.tsx'

/**
 * Shows the sign-in screen while nobody is signed in, and the app once someone is. `auth` is
 * nothing in a build with no Supabase project set, which says so and stops there.
 *
 * The app is taken off the page whenever the person leaves, and put back fresh for the next one.
 */
export function AuthGate({ auth, children, ...signIn }: SignInOptions & { auth: Auth | null; children: ReactNode }) {
  if (!auth) return <NotSetUp appName={signIn.appName} privacyHref={signIn.privacyHref} />
  return (
    <Gate auth={auth} signIn={signIn}>
      {children}
    </Gate>
  )
}

function Gate({ auth, signIn, children }: { auth: Auth; signIn: SignInOptions; children: ReactNode }) {
  const state = useSyncExternalStore(auth.subscribe, auth.getState)
  switch (state.status) {
    case 'loading':
      return <Waiting>opening…</Waiting>
    case 'leaving':
      return <Waiting>signing out…</Waiting>
    case 'signedOut':
      return <SignInScreen auth={auth} notice={state.notice} held={state.held} {...signIn} />
    case 'signedIn':
      return (
        <SignedInContext key={state.session.userId} value={{ auth, session: state.session, problem: state.problem }}>
          {children}
        </SignedInContext>
      )
  }
}

function Waiting({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <p role="status" className="text-dim">
        {children}
      </p>
    </main>
  )
}

function NotSetUp({ appName, privacyHref }: { appName: string; privacyHref?: string | undefined }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-4 py-8">
      <title>{appName}</title>
      <h1 className="text-4xl font-bold">{appName}</h1>
      <p className="text-dim">
        sign-in isn't set up in this build, so there's nothing to open yet. this is a preview without a server behind
        it.
      </p>
      {privacyHref && (
        <p className="text-sm text-dim">
          <a href={privacyHref} className="inline-flex min-h-11 items-center underline underline-offset-4">
            privacy policy
          </a>
        </p>
      )}
    </main>
  )
}
