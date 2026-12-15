/** What a build can be given. All of it is public: it ends up in the page. */
interface ImportMetaEnv {
  /** The Supabase project. Without both of these, the build has no sign-in. */
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_SUPABASE_ANON_KEY?: string
  /** Google's OAuth client id for this site. Unset: no Google sign-in. */
  readonly VITE_GOOGLE_CLIENT_ID?: string
  /** Cloudflare Turnstile's site key. Unset: no check before a code is emailed. */
  readonly VITE_TURNSTILE_SITE_KEY?: string
}
