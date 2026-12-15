/*
 * Runs the fake Supabase as a server: `node packages/testing/src/serve-fake-supabase.ts`.
 * FAKE_SUPABASE_PORT picks the port. Playwright starts this for the browser tests.
 */
import { startFakeSupabase } from './fake-supabase.ts'
import { serveFakeSupabase } from './fake-supabase-server.ts'

const fake = await startFakeSupabase()
const server = await serveFakeSupabase(fake, { port: Number(process.env['FAKE_SUPABASE_PORT'] ?? 54331) })
console.log(`fake supabase at ${server.url}`)
