import { createContext, use } from 'react'
import type { Auth } from '@kit/auth-core'
import type { Session } from '@kit/auth-core'

export interface SignedIn {
  auth: Auth
  session: Session
  /** Why they are still here after asking to sign out. */
  problem?: string | undefined
}

export const SignedInContext = createContext<SignedIn | null>(null)

/** Who is signed in. Only for what renders inside an `AuthGate`. */
export function useSession(): Session {
  const signedIn = use(SignedInContext)
  if (!signedIn) throw new Error('useSession() only works inside an <AuthGate>')
  return signedIn.session
}

/** The same, and the sign-in itself, or nothing outside a gate. */
export const useSignedIn = (): SignedIn | null => use(SignedInContext)
