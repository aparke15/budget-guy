import type { ThemeController } from '@kit/theme'
import { SignedIn } from './auth/signed-in.tsx'
import { supabaseServer, type Server } from '@kit/budget-core/data/server'
import { supabase } from './supabase.ts'

function serverFor(userId: string): Server {
  if (!supabase) throw new Error('nobody can be signed in without a project')
  return supabaseServer(supabase, userId)
}

/** What's behind the sign-in screen. main.tsx loads it on its own. */
export const App = ({ theme }: { theme: ThemeController }) => <SignedIn theme={theme} serverFor={serverFor} />
