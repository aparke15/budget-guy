/*
 * A server around the fake Supabase, for tests where the app runs in a browser. All the behaviour
 * is in fake-supabase.ts: this only carries requests to it and replies back.
 */
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'

import { ConnectionLost, type FakeSupabase } from './fake-supabase.ts'

export type FakeSupabaseServer = { url: string; close(): Promise<void> }

async function toRequest(incoming: IncomingMessage, origin: string): Promise<Request> {
  const chunks: Buffer[] = []
  for await (const chunk of incoming) chunks.push(chunk as Buffer)
  const headers = new Headers()
  for (const [name, value] of Object.entries(incoming.headers)) {
    for (const one of [value].flat()) if (one !== undefined) headers.append(name, one)
  }
  const method = incoming.method ?? 'GET'
  return new Request(new URL(incoming.url ?? '/', origin), { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : Buffer.concat(chunks) })
}

/**
 * Listens on this machine only. Port 0 picks a free one. The control calls (see
 * fake-supabase-control.ts) are served too, so never put this where anyone else can reach it.
 */
export async function serveFakeSupabase(fake: Pick<FakeSupabase, 'handle'>, { port = 0, host = '127.0.0.1' } = {}): Promise<FakeSupabaseServer> {
  const server = createServer((incoming, outgoing) => {
    void (async () => {
      try {
        const response = await fake.handle(await toRequest(incoming, `http://${incoming.headers.host ?? host}`))
        // One request per connection. A browser that finds a connection it was reusing has dropped
        // sends the request again by itself, so the app would never see a lost reply, and a command
        // lost "once" would arrive twice.
        outgoing.writeHead(response.status, { ...Object.fromEntries(response.headers), connection: 'close' })
        outgoing.end(Buffer.from(await response.arrayBuffer()))
      } catch (error) {
        // No reply at all, which the browser reports the way it reports being offline.
        if (!(error instanceof ConnectionLost)) console.error('fake supabase:', error)
        incoming.socket.destroy()
      }
    })()
  })
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, host, resolve))
  return {
    url: `http://${host}:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        // Requests that trouble is holding would keep it open.
        server.closeAllConnections()
      }),
  }
}
