import { connect } from '@kit/auth'

/*
 * The app's one connection to its Supabase project. A build without the two settings has none: it
 * still opens, and says that sign-in isn't set up.
 */

const env = import.meta.env
const given = (value: string | undefined) => value?.trim() || undefined

const connection = connect({ url: env.VITE_SUPABASE_URL, anonKey: env.VITE_SUPABASE_ANON_KEY })

/** The client every request goes through, carrying the session. */
export const supabase = connection?.supabase ?? null
/** Who is signed in, and the ways in and out. */
export const auth = connection?.auth ?? null

export const googleClientId = given(env.VITE_GOOGLE_CLIENT_ID)
export const turnstileSiteKey = given(env.VITE_TURNSTILE_SITE_KEY)
