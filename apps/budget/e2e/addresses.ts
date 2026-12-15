/*
 * Where the browser tests find things. Set E2E_PORT to move both, for instance to run the tests in
 * two checkouts at once.
 */
const port = Number(process.env['E2E_PORT'] ?? 4183)

/** The built app, served by Wrangler the way Cloudflare Pages serves it. */
export const APP_URL = `http://127.0.0.1:${port}`
/** The fake Supabase (packages/testing). A build of the app that talks to Supabase is pointed here. */
export const SUPABASE_URL = `http://127.0.0.1:${port + 1}`

export const APP_PORT = port
export const SUPABASE_PORT = port + 1
