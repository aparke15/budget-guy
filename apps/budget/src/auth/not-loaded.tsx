import { Button } from '@kit/ui'

/**
 * In place of the app when its code couldn't be loaded. With a connection the page reloads by itself
 * first, or offers a repair (see `reloadOnChunkError`), so this is for what that doesn't cover.
 */
export function NotLoaded() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-bold">the app didn&apos;t load</h1>
      <p className="text-dim">part of it is missing on this device. check your connection, then reload.</p>
      <Button variant="primary" onClick={() => location.reload()}>
        reload
      </Button>
    </main>
  )
}
