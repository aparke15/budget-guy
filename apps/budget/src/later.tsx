import { useEffect, useState, type ComponentType } from 'react'

/**
 * A component whose code is still on its way, and nothing until it's here. Not with `lazy` and
 * `Suspense`: React keeps what was suspended back for up to 300 ms, so that a page doesn't flicker,
 * and for the app itself that would double the time it takes to open.
 */
export function Later<P extends object>({ component, props }: { component: Promise<ComponentType<P>>; props: P }) {
  const [Loaded, setLoaded] = useState<ComponentType<P>>()
  useEffect(() => void component.then((loaded) => setLoaded(() => loaded)), [component])
  return Loaded && <Loaded {...props} />
}
