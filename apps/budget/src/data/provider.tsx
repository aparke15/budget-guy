import { BudgetProvider as Provider, type Stopped } from '@kit/budget-core/data/provider'
import type { Server } from '@kit/budget-core/data/server'
import { webPlatform } from '@kit/budget-core/web/platform'
import { Button } from '@kit/ui'
import type { ReactNode } from 'react'

/**
 * Opens the person's budget in this browser and gives it to everything inside. Pass the same `server`
 * on every render, and a new one for another person.
 */
export function BudgetProvider({ userId, server, children }: { userId: string; server: Server; children: ReactNode }) {
  return (
    <Provider userId={userId} server={server} platform={webPlatform} stopped={stopped}>
      {children}
    </Provider>
  )
}

function stopped(why: Stopped) {
  if (why.why === 'failed') {
    return (
      <Notice title="your budget couldn't be opened">
        this browser isn't letting the app keep anything on this device. a private window can cause that, and so can a full disk.
      </Notice>
    )
  }
  if (why.why === 'cleared') return <Notice title="this tab is out of date">reload to carry on.</Notice>
  const offline = why.why === 'offline'
  return (
    <Notice title={offline ? "you're offline" : "your budget can't be reached"} retry={why.retry}>
      {offline ? '' : "the server isn't answering the way it should. "}the first time on a device, the app needs a connection to get
      your budget. after that it opens without one.
    </Notice>
  )
}

function Notice({ title, retry = () => location.reload(), children }: { title: string; retry?: () => void; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-bold">{title}</h1>
      <p className="text-dim">{children}</p>
      <Button variant="primary" onClick={retry}>
        try again
      </Button>
    </main>
  )
}
