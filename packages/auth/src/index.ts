export { Account } from './account.tsx'
export { connect, type Connection, type ConnectOptions } from './client.ts'
export { AuthGate } from './gate.tsx'
export { useSession } from './signed-in.ts'
export type { SignInOptions } from './sign-in.tsx'
// The sign-in itself is plain TypeScript, in a package of its own that an app without a web page can
// use too. Web apps get it from here.
export { createSupabase, LOGIN_NAME, type Auth, type AuthState, type DeviceData, type Held, type Result, type Session, type Supabase } from '@kit/auth-core'
